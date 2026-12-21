#!/usr/bin/env node
// Visual regression: screenshot routes x views and compare them with an approved baseline, pixel by pixel.
// Usage: node visual.mjs [dir] [--update] [--routes /,/pricing] [--views phone-light,desktop-dark] [--threshold 0.2]
//                       [--tolerance 24] [--base URL] [--cmd "..."] [--dev] [--json]
//   --update      record the current screenshots as the new baseline (do this only after a human looked at them)
//   --threshold   max % of changed pixels per shot before FAIL (default 0.2)
//   --max-pixels  max changed pixels per shot before FAIL, whatever the % (default 100: small text changes on big pages count)
//   --tolerance   per-channel color difference ignored as noise, 0-255 (default 24; antialiasing, font hinting)
// Baselines live in "ultron-visual/" (commit them); current shots and red diff images in .ultron/visual/.
// Config "visual": { "routes": ["/"], "views": ["phone-light", "desktop-light", "desktop-dark"], "dir": "ultron-visual", "threshold": 0.2, "maxPixels": 100, "mask": ["css:.clock"] }
// Animations and transitions are frozen, the caret hidden and "mask" selectors blanked so only real changes count.
// Verdict: PASS (all within threshold) · FAIL (a shot changed or its size changed) · NOT_RUN(empty: no baseline yet | unavailable: no browser/app).
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, findRoot, readConfig, ultronDir, relPath, launchBrowser, writeState, extraHeaders, PASS, FAIL, NOT_RUN, verdict, fmtVerdict } from './_lib.mjs';
import { openApp } from './_app.mjs';

const a = parseArgs(process.argv.slice(2), ['update', 'json', 'dev']);
const root = path.resolve(a._[0] || findRoot());
const vc = (readConfig(root).visual) || {};
const routes = String(a.routes || '').split(',').filter(Boolean).length ? String(a.routes).split(',').filter(Boolean) : (vc.routes || ['/']);
const views = String(a.views || '').split(',').filter(Boolean).length ? String(a.views).split(',').filter(Boolean) : (vc.views || ['phone-light', 'desktop-light', 'desktop-dark']);
const threshold = Number(a.threshold ?? vc.threshold ?? 0.2);
const tolerance = Math.max(0, Math.min(255, Number(a.tolerance ?? vc.tolerance ?? 24)));
const maxPixels = Math.max(0, Number(a['max-pixels'] ?? vc.maxPixels ?? 100));
const baseDir = path.join(root, vc.dir || 'ultron-visual');
const work = ultronDir(root, 'visual');
const VIEW = { phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }, tablet: { viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }, desktop: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 } };
const say = (s) => { if (!a.json) console.log(s); };
const shotName = (route, view) => `${(route.replace(/^\/+|\/+$/g, '') || 'home').replace(/[^\w.-]+/g, '_')}--${view}.png`;

function finish(v, rows = []) {
  writeState(root, { lastVisual: { at: new Date().toISOString(), verdict: v, changed: rows.filter((r) => r.state === FAIL).map((r) => r.name) } });
  if (a.json) console.log(JSON.stringify({ verdict: v, shots: rows }));
  else say(`visual: ${fmtVerdict(v)}${v.detail ? ` · ${v.detail}` : ''}`);
  process.exit(v.state === PASS ? 0 : v.state === FAIL ? 1 : 2);
}

for (const v of views) { const [view, theme] = v.split('-'); if (!VIEW[view] || !['light', 'dark'].includes(theme)) finish(verdict(FAIL, null, `unknown view "${v}" (use phone|tablet|desktop-light|dark)`)); }
if (!a.update && !fs.existsSync(baseDir)) finish(verdict(NOT_RUN, 'empty', `no baseline in ${relPath(root, baseDir)}: look at the UI, then record one with --update`));

const app = await openApp({ root, base: a.base, prod: !a.dev, cmd: a.cmd, logName: 'visual-server' });
if (app.verdict) finish(app.verdict);
const L = await launchBrowser(root);
if (!L.browser) { app.stop(); finish(verdict(NOT_RUN, 'unavailable', L.why)); }
const browser = L.browser;
const rows = [];
try {
  fs.mkdirSync(path.join(work, 'current'), { recursive: true }); fs.mkdirSync(path.join(work, 'diff'), { recursive: true });
  const FREEZE = '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important;scroll-behavior:auto!important}';
  for (const v of views) {
    const [view, theme] = v.split('-');
    const ctx = await browser.newContext({ ...VIEW[view], extraHTTPHeaders: extraHeaders(), colorScheme: theme, reducedMotion: 'reduce', locale: vc.locale || 'ar-DZ', timezoneId: 'UTC' });
    const page = await ctx.newPage();
    for (const route of routes) {
      const name = shotName(route, v);
      try {
        await page.goto(app.base + route, { waitUntil: 'networkidle', timeout: 45_000 });
        await page.addStyleTag({ content: FREEZE });
        for (const m of vc.mask || []) { const sel = String(m).replace(/^css:/, ''); await page.$$eval(sel, (els) => els.forEach((e) => { e.style.visibility = 'hidden'; })).catch(() => {}); }
        await page.evaluate(() => document.fonts && document.fonts.ready);
        const buf = await page.screenshot({ fullPage: true, animations: 'disabled', caret: 'hide' });
        fs.writeFileSync(path.join(work, 'current', name), buf);
        if (a.update) { fs.mkdirSync(baseDir, { recursive: true }); fs.writeFileSync(path.join(baseDir, name), buf); rows.push({ name, ...verdict(PASS, null, 'baseline recorded') }); continue; }
        const basePng = path.join(baseDir, name);
        if (!fs.existsSync(basePng)) { rows.push({ name, ...verdict(NOT_RUN, 'empty', 'no baseline for this shot (--update to add it)') }); continue; }
        // Pixel comparison inside the browser: no image library needed.
        const cmp = await page.evaluate(async ({ b64a, b64b, tol }) => {
          const load = (b64) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = 'data:image/png;base64,' + b64; });
          const [ia, ib] = await Promise.all([load(b64a), load(b64b)]);
          if (ia.width !== ib.width || ia.height !== ib.height) return { sizeA: [ia.width, ia.height], sizeB: [ib.width, ib.height] };
          const c = (img) => { const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height; const x = cv.getContext('2d'); x.drawImage(img, 0, 0); return x.getImageData(0, 0, img.width, img.height); };
          const da = c(ia), db = c(ib); const out = new ImageData(da.width, da.height); let changed = 0;
          for (let p = 0; p < da.data.length; p += 4) {
            const d = Math.max(Math.abs(da.data[p] - db.data[p]), Math.abs(da.data[p + 1] - db.data[p + 1]), Math.abs(da.data[p + 2] - db.data[p + 2]));
            if (d > tol) { changed++; out.data[p] = 255; out.data[p + 1] = 0; out.data[p + 2] = 0; out.data[p + 3] = 255; }
            else { const g = (db.data[p] + db.data[p + 1] + db.data[p + 2]) / 3; out.data[p] = out.data[p + 1] = out.data[p + 2] = g; out.data[p + 3] = 70; }
          }
          let diff = null;
          if (changed) { const cv = document.createElement('canvas'); cv.width = da.width; cv.height = da.height; cv.getContext('2d').putImageData(out, 0, 0); diff = cv.toDataURL('image/png').split(',')[1]; }
          return { changed, total: da.width * da.height, diff };
        }, { b64a: fs.readFileSync(basePng).toString('base64'), b64b: buf.toString('base64'), tol: tolerance });
        if (cmp.sizeA) { rows.push({ name, ...verdict(FAIL, null, `size changed ${cmp.sizeA.join('x')} -> ${cmp.sizeB.join('x')}`), current: relPath(root, path.join(work, 'current', name)) }); continue; }
        const pct = (100 * cmp.changed) / cmp.total;
        let diffPath = null;
        if (cmp.diff) { diffPath = path.join(work, 'diff', name); fs.writeFileSync(diffPath, Buffer.from(cmp.diff, 'base64')); }
        const over = pct > threshold || cmp.changed > maxPixels;
        rows.push({ name, ...(over ? verdict(FAIL, null, `${cmp.changed} px changed (${pct.toFixed(2)}%; limits ${maxPixels} px / ${threshold}%)`) : verdict(PASS, null, `${cmp.changed} px changed`)), diff: diffPath && relPath(root, diffPath), current: relPath(root, path.join(work, 'current', name)) });
      } catch (e) { rows.push({ name, ...verdict(FAIL, null, `could not capture: ${String(e.message).split('\n')[0].slice(0, 160)}`) }); }
    }
    await ctx.close();
  }
} finally { await browser.close().catch(() => {}); app.stop(); }

for (const r of rows) if (r.state !== PASS || a.update) say(`${fmtVerdict(r).padEnd(16)} ${r.name}${r.detail ? ` · ${r.detail}` : ''}${r.diff ? ` · diff ${r.diff}` : ''}`);
if (a.update) finish(verdict(PASS, null, `baseline recorded: ${rows.length} shot(s) in ${relPath(root, baseDir)} (commit it)`), rows);
const fails = rows.filter((r) => r.state === FAIL); const empties = rows.filter((r) => r.state === NOT_RUN);
if (fails.length) finish(verdict(FAIL, null, `${fails.length}/${rows.length} shot(s) changed: Read the diff images, then fix the UI or approve with --update`), rows);
if (empties.length === rows.length) finish(verdict(NOT_RUN, 'empty', 'no baseline shots matched'), rows);
if (empties.length) finish(verdict(NOT_RUN, 'empty', `${empties.length} shot(s) without baseline; ${rows.length - empties.length} unchanged`), rows);
finish(verdict(PASS, null, `${rows.length} shot(s) unchanged`), rows);
