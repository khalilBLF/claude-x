#!/usr/bin/env node
// Runtime proof: start the app, request every route, read server errors, stop it. Verdict PASS / FAIL / NOT_RUN.
// Usage: node smoke.mjs [dir] [--prod] [--cmd "..."] [--base https://live.example] [--routes /,/api/health,/x=404]
//                       [--browser] [--audit] [--shots] [--flows] [--design] [--strict] [--max 25] [--json]
//   --browser  headless Chrome per page: runtime/hydration errors, failed requests, broken images, blank screen,
//              unexpected redirects, phone overflow, navigation failures (failure screenshot saved)
//   --audit    accessibility heuristics (serious vs info) + performance (LCP, CLS, JS/page weight, large or slow assets)
//   --shots    one capped contact sheet (phone+desktop x light+dark, more views via config) at .ultron/shots/sheet.png
//   --flows    regression: re-run acceptance steps of every passing feature; failures are recorded as regressions
//   --design   rendered design review of the first pages (config smoke.designMax, default 3) with the skill's ud-check:
//              overflow, contrast, small text, targets, headings, labels, focus, reduced motion, at 1280 and 390 px, light + dark
//   --strict   serious a11y findings and perf budget overruns FAIL instead of WARN
// Config (.claude/ultron/config.json) "smoke": { "routes": { "include": ["/x"], "exclude": ["/admin*"], "params": { "/products/[id]": ["/products/1"] }, "max": 25 },
//   "headers": { "cookie": "session=test" }, "budgets": { "lcpMs": 2500, "cls": 0.1, "jsKB": 350, "totalKB": 1600, "requests": 80 },
//   "allowErrors": [{ "pattern": "...", "reason": "..." }], "shotViews": [{ "view": "desktop", "theme": "light", "locale": "en" }] }
// These are heuristics: they find common problems; they are not a WCAG conformance audit or a lab-grade perf test.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, findRoot, relPath, ultronDir, compress, ERR_RE, ACCESS_LOG, stripAnsi, secs, kb, sleep, walk, findCodeRoutes, detectServerCmd, startServer, launchBrowser, writeState, readConfig, runAsync, readJsonc, extraHeaders, PASS, FAIL, NOT_RUN } from './_lib.mjs';
import { findDesignTool } from './_skill.mjs';
import { runFeature, formatResult } from './_flow.mjs';
import { loadFeatures, recordRegression } from './_features.mjs';
import { redactText } from './_secrets.mjs';

const a = parseArgs(process.argv.slice(2), ['prod', 'browser', 'shots', 'audit', 'flows', 'strict', 'json', 'design']);
const root = path.resolve(a._[0] || findRoot());
if (a.shots || a.audit) a.browser = true;
const cfg = readConfig(root); const sc = cfg.smoke || {};
const lines = []; let fails = 0, warns = 0; const notRun = [];
const report = { routes: [], browser: [], a11y: { serious: 0, info: 0 }, perf: [], regressions: [] };
// An invalid pattern in the config is reported once and ignored, not a crash of the whole check.
const allow = [...(sc.allowErrors || []), ...((cfg.flow || {}).allowErrors || [])].filter((x) => x && x.pattern && x.reason).map((x) => { try { return new RegExp(x.pattern, 'i'); } catch (e) { console.error(`smoke: allowErrors pattern ignored (${e.message})`); return null; } }).filter(Boolean);
const allowed = (m) => allow.some((re) => re.test(m));
const BUDGET = { lcpMs: 2500, cls: 0.1, jsKB: 350, totalKB: 1600, requests: 80, ...(sc.budgets || {}) };
const out = (state, why) => {
  if (a.json) console.log(JSON.stringify({ state, reason: why || null, fails, warns, notRun, ...report }));
  else { lines.push(`smoke: ${state}${why ? ` (${why})` : ''}`); console.log(lines.join('\n')); }
  writeState(root, { lastSmoke: { at: new Date().toISOString(), state, fails, warns, ok: state === PASS } });
  setTimeout(() => process.exit(state === PASS ? 0 : state === FAIL ? 1 : 2), 300);
};

// ---------- routes ----------
function discover() {
  const routes = []; const dynamic = [];
  const appDir = ['src/app', 'app'].map((d) => path.join(root, d)).find((d) => fs.existsSync(d) && fs.statSync(d).isDirectory() && fs.readdirSync(d).some((f) => /^(page|layout)\./.test(f)));
  const pagesDir = ['src/pages', 'pages'].map((d) => path.join(root, d)).find((d) => fs.existsSync(d) && fs.statSync(d).isDirectory());
  const walkDir = (d, fn) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); e.isDirectory() ? (e.name !== 'node_modules' && walkDir(p, fn)) : fn(p); } };
  if (appDir) walkDir(appDir, (p) => {
    const base = path.basename(p);
    const isPage = /^page\.(tsx|ts|jsx|js|mdx)$/.test(base), isRoute = /^route\.(ts|js|tsx|jsx)$/.test(base);
    if (!isPage && !isRoute) return;
    const segs = path.relative(appDir, path.dirname(p)).split(path.sep).filter(Boolean);
    if (segs.some((s) => s.startsWith('@') || s.startsWith('_') || s.startsWith('(.'))) return;
    if (isRoute && !/export\s+(async\s+)?(function|const)\s+GET\b|export\s*\{[^}]*\bGET\b/.test(fs.readFileSync(p, 'utf8'))) return;
    const url = '/' + segs.filter((s) => !(s.startsWith('(') && s.endsWith(')'))).join('/');
    (segs.some((s) => s.startsWith('[')) ? dynamic : routes).push({ path: url, kind: isRoute ? 'api' : 'page' });
  });
  else if (pagesDir) walkDir(pagesDir, (p) => {
    const r = path.relative(pagesDir, p).replace(/\\/g, '/').replace(/\.(tsx|ts|jsx|js)$/, '');
    if (!/\.(tsx|ts|jsx|js)$/.test(p) || /(^|\/)_/.test(r)) return;
    const url = '/' + r.replace(/(^|\/)index$/, '');
    (r.includes('[') ? dynamic : routes).push({ path: url, kind: r.startsWith('api/') ? 'api' : 'page' });
  });
  else {
    const files = []; walk(root, (p, rel) => files.push(rel));
    for (const r of findCodeRoutes(root, files)) {
      if (r.method !== 'GET') continue;
      (/[:*({<]/.test(r.path) ? dynamic : routes).push({ path: r.path, kind: 'unknown' });
    }
  }
  return { routes, dynamic };
}
function plan() {
  if (a.routes) return { routes: String(a.routes).split(',').map((p) => { const [r, st] = p.trim().split('='); return { path: r, expect: st ? Number(st) : null, kind: 'listed' }; }), dynamic: [], skipped: [] };
  const rc = sc.routes || {}; const d = discover(); const params = rc.params || {};
  const glob = (g) => new RegExp('^' + g.replace(/[.+?^${}()|\\]/g, '\\$&').replace(/\*/g, '.*') + '$');
  const excl = (rc.exclude || []).map(glob);
  let routes = [...d.routes];
  const untested = [];
  for (const dy of d.dynamic) { const concrete = [].concat(params[dy.path] || []); if (concrete.length) concrete.forEach((c) => routes.push({ path: c, kind: dy.kind, from: dy.path })); else untested.push(dy.path); }
  for (const inc of rc.include || []) routes.push({ path: inc, kind: 'listed' });
  if (!routes.length) routes.push({ path: '/', kind: 'unknown' });
  routes = [...new Map(routes.filter((r) => !excl.some((re) => re.test(r.path))).map((r) => [r.path, r])).values()].sort((x, y) => x.path.localeCompare(y.path));
  const max = Number(a.max || rc.max || 25);
  return { routes: routes.slice(0, max), dynamic: untested, skipped: routes.slice(max).map((r) => r.path) };
}

// ---------- in-page checks (run inside the browser) ----------
const PAGE_CHECKS = () => {
  const d = document.documentElement; const body = document.body;
  const wide = [...body.querySelectorAll('*')].find((el) => el.getBoundingClientRect().width > d.clientWidth + 2 && getComputedStyle(el).position !== 'fixed');
  const broken = [...document.images].filter((i) => i.complete && i.getAttribute('src') && i.naturalWidth === 0).map((i) => i.getAttribute('src').slice(0, 80));
  const blank = !(body.innerText || '').trim() && !body.querySelector('img,svg,canvas,video,input,iframe');
  return { sw: d.scrollWidth, cw: d.clientWidth, wide: wide ? wide.tagName.toLowerCase() + (typeof wide.className === 'string' && wide.className ? '.' + wide.className.split(' ')[0] : '') : '', broken, blank };
};
const A11Y = () => {
  const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0'; };
  const nm = (el) => (el.getAttribute('aria-label') || (el.getAttribute('aria-labelledby') && (document.getElementById(el.getAttribute('aria-labelledby')) || {}).innerText) || el.innerText || el.getAttribute('title') || (el.querySelector('img[alt]') || {}).alt || el.value || (el.querySelector('svg title') || {}).textContent || '').trim();
  const who = (el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/)[0] : '') + ((el.innerText || '').trim() ? ` "${el.innerText.trim().slice(0, 20)}"` : '');
  const out = []; const add = (sev, rule, el) => out.push([sev, rule, typeof el === 'string' ? el : who(el)]);
  const cv = document.createElement('canvas'); cv.width = cv.height = 1; const cx = cv.getContext('2d', { willReadFrequently: true });
  const rgba = (c) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); const v = cx.getImageData(0, 0, 1, 1).data; return [v[0], v[1], v[2], v[3] / 255]; };
  const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const s = getComputedStyle(e); if (s.backgroundImage !== 'none') return null; const c = rgba(s.backgroundColor); if (c[3] > 0.9) return c; } const b = rgba(getComputedStyle(document.body).backgroundColor); return b[3] > 0.9 ? b : [255, 255, 255, 1]; };
  const FOCUSABLE = 'a[href],button,input:not([type=hidden]),select,textarea,[tabindex],[contenteditable=true],summary';
  document.querySelectorAll('img').forEach((el) => { if (vis(el) && !el.hasAttribute('alt')) add('serious', 'img without alt (use alt="" if decorative)', el); });
  document.querySelectorAll('button,a[href],[role=button],[role=link],[role=menuitem],[role=tab]').forEach((el) => { if (vis(el) && !nm(el)) add('serious', 'control without accessible name', el); });
  document.querySelectorAll('input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=image]),select,textarea').forEach((el) => { if (vis(el) && !((el.labels && el.labels.length) || el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.title)) add('serious', el.placeholder ? 'input labelled only by placeholder' : 'input without label', el); });
  if (!document.documentElement.lang) add('serious', 'html without lang', 'html');
  const text = (document.body.innerText || '');
  if (/[؀-ۿ]{3,}/.test(text) && getComputedStyle(document.documentElement).direction !== 'rtl' && !document.querySelector('[dir=rtl]')) add('serious', 'Arabic text but the page is not dir="rtl"', 'html');
  // ARIA misuse
  document.querySelectorAll('[aria-hidden=true]').forEach((el) => { if (el.matches(FOCUSABLE) || el.querySelector(FOCUSABLE)) add('serious', 'aria-hidden content contains focusable elements', el); });
  document.querySelectorAll('[aria-labelledby],[aria-describedby],[aria-controls]').forEach((el) => { for (const at of ['aria-labelledby', 'aria-describedby', 'aria-controls']) for (const id of (el.getAttribute(at) || '').split(/\s+/).filter(Boolean)) if (!document.getElementById(id)) add('serious', `${at} points to missing id "${id}"`, el); });
  const ROLES = 'alert alertdialog application article banner button cell checkbox columnheader combobox complementary contentinfo definition dialog directory document feed figure form grid gridcell group heading img link list listbox listitem log main marquee math menu menubar menuitem menuitemcheckbox menuitemradio meter navigation none note option presentation progressbar radio radiogroup region row rowgroup rowheader scrollbar search searchbox separator slider spinbutton status switch tab table tablist tabpanel term textbox timer toolbar tooltip tree treegrid treeitem generic'.split(' ');
  document.querySelectorAll('[role]').forEach((el) => { const r = el.getAttribute('role').trim().split(/\s+/)[0]; if (r && !ROLES.includes(r)) add('serious', `invalid ARIA role "${r}"`, el); });
  document.querySelectorAll('[tabindex]').forEach((el) => { if (Number(el.getAttribute('tabindex')) > 0) add('info', 'positive tabindex changes the natural focus order', el); });
  document.querySelectorAll('div[onclick],span[onclick],li[onclick],img[onclick]').forEach((el) => { if (!el.hasAttribute('tabindex') && !el.getAttribute('role')) add('serious', 'click handler on a non-focusable element (keyboard users cannot reach it)', el); });
  // structure
  const h1 = [...document.querySelectorAll('h1')].filter(vis).length; if (h1 !== 1) add('info', `page has ${h1} visible h1`, 'h1');
  let prev = 0; for (const h of [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].filter(vis)) { const l = Number(h.tagName[1]); if (prev && l > prev + 1) { add('info', `heading level skips from h${prev} to h${l}`, h); break; } prev = l; }
  if (!document.querySelector('main,[role=main]')) add('info', 'no <main> landmark', 'body');
  // contrast (WCAG 1.4.3 thresholds; text over images/gradients is skipped, not passed)
  const seen = new Set(); let n = 0; const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (tw.nextNode() && n < 500) {
    const el = tw.currentNode.parentElement; if (!tw.currentNode.textContent.trim() || !el || seen.has(el) || !vis(el)) continue; seen.add(el); n++;
    const cs = getComputedStyle(el); const fg = rgba(cs.color); const bg = bgOf(el); if (!bg || fg[3] < 0.5) continue;
    const r = (Math.max(lum(fg), lum(bg)) + 0.05) / (Math.min(lum(fg), lum(bg)) + 0.05);
    const need = parseFloat(cs.fontSize) >= 24 || (parseFloat(cs.fontSize) >= 18.66 && Number(cs.fontWeight) >= 700) ? 3 : 4.5;
    if (r < need) add('serious', `low contrast ${r.toFixed(1)}:1 (needs ${need})`, el);
  }
  // target size (WCAG 2.2 2.5.8: 24x24 minimum), phones only
  if (matchMedia('(pointer: coarse)').matches) document.querySelectorAll('button,a[href],[role=button],input[type=checkbox],input[type=radio],select').forEach((el) => {
    if (!vis(el) || (el.tagName === 'A' && getComputedStyle(el).display === 'inline')) return;
    const r = el.getBoundingClientRect(); if (r.width < 24 || r.height < 24) add('serious', `tap target ${Math.round(r.width)}x${Math.round(r.height)} < 24px`, el);
  });
  return out;
};
// Focus visibility + keyboard reach: Tab through up to 12 elements; compare focused vs blurred styles.
async function keyboardChecks(page) {
  const found = []; const seen = new Set(); let invisible = 0, reached = 0;
  const interactive = await page.evaluate(() => document.querySelectorAll('a[href],button,input:not([type=hidden]),select,textarea').length);
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab');
    const r = await page.evaluate(() => {
      const el = document.activeElement; if (!el || el === document.body) return null;
      if (/^(nextjs-portal|vite-error-overlay|astro-dev-toolbar|nuxt-devtools)/i.test(el.tagName) || el.closest('nextjs-portal,[data-nextjs-toast],[data-nextjs-dev-tools-button]')) return { dev: true };
      const pick = (s) => [s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0 ? s.outlineStyle + s.outlineWidth + s.outlineColor : '', s.boxShadow, s.backgroundColor, s.borderColor, s.textDecorationLine, s.color].join('|');
      const on = pick(getComputedStyle(el)); el.blur(); const off = pick(getComputedStyle(el)); el.focus();
      const id = el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + ((el.innerText || el.getAttribute('aria-label') || '').trim() ? ` "${(el.innerText || el.getAttribute('aria-label')).trim().slice(0, 20)}"` : '');
      return { id, visible: on !== off };
    }).catch(() => null);
    if (!r) continue; if (r.dev) continue; if (seen.has(r.id)) break; seen.add(r.id); reached++;
    if (!r.visible) { invisible++; if (invisible <= 3) found.push(['serious', 'no visible focus indicator', r.id]); }
  }
  if (interactive && !reached) found.push(['serious', 'no element is reachable with the Tab key', 'body']);
  return found;
}
const PERF = async () => {
  let lcp = null, cls = null;
  const sup = (PerformanceObserver.supportedEntryTypes || []);
  try { if (sup.includes('largest-contentful-paint')) new PerformanceObserver((l) => { for (const e of l.getEntries()) lcp = e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true }); } catch {}
  try { if (sup.includes('layout-shift')) { cls = 0; new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) cls += e.value; }).observe({ type: 'layout-shift', buffered: true }); } } catch {}
  await new Promise((r) => setTimeout(r, 600));
  const res = performance.getEntriesByType('resource'); const nav = performance.getEntriesByType('navigation')[0] || {};
  const size = (r) => r.transferSize || r.encodedBodySize || 0;
  const js = res.filter((r) => r.initiatorType === 'script' || /\.m?js(\?|$)/.test(r.name)).reduce((s, r) => s + size(r), 0);
  const short = (u) => { try { const x = new URL(u); return (x.origin === location.origin ? '' : x.host) + x.pathname.slice(-50); } catch { return u.slice(-50); } };
  const large = res.filter((r) => size(r) > 250 * 1024).sort((x, y) => size(y) - size(x)).slice(0, 3).map((r) => `${short(r.name)} ${Math.round(size(r) / 1024)}KB`);
  const slow = res.filter((r) => r.duration > 1000).sort((x, y) => y.duration - x.duration).slice(0, 3).map((r) => `${short(r.name)} ${Math.round(r.duration)}ms`);
  return { lcp: lcp === null ? null : Math.round(lcp), cls: cls === null ? null : Math.round(cls * 1000) / 1000, js, total: res.reduce((s, r) => s + size(r), 0) + size(nav), requests: res.length + 1, large, slow };
};

// ---------- run ----------
async function run(cmd) {
  const P = plan();
  const srv = a.base
    ? { base: String(a.base).replace(/\/$/, ''), text: '', bootSecs: '0', exited: null, logFile: null, stop() {} }
    : await startServer({ root, cmd, logName: 'smoke-server' });
  if (!srv.base) {
    lines.push(`smoke: server not reachable after ${srv.bootSecs}s (${srv.exited !== null ? 'process exited ' + srv.exited : 'timeout'}) [${cmd}]`);
    compress(redactText(srv.text)).forEach((l) => lines.push('  ' + l));
    srv.stop(); return out(srv.exited === 127 ? NOT_RUN : FAIL, srv.exited === 127 ? 'unavailable' : 'server did not start');
  }
  const base = srv.base; const headers = { 'user-agent': 'ultron-smoke', ...extraHeaders(), ...(sc.headers || {}) };
  lines.push(`server up ${base} in ${srv.bootSecs}s [${cmd}]`);
  const htmlPages = []; const before = srv.text.length;
  for (const r of [...P.routes, { path: '/__ultron_404_check', expect: 404, probe: true }]) {
    await sleep(150);
    const t = Date.now(); const mark = srv.text.length;
    try {
      const res = await fetch(base + r.path, { signal: AbortSignal.timeout(90_000), headers, redirect: 'manual' });
      let final = res; let hops = 0; let to = null;
      while (final.status >= 300 && final.status < 400 && final.headers.get('location') && hops < 5 && !(r.expect >= 300 && r.expect < 400)) {
        to = new URL(final.headers.get('location'), base + r.path); hops++;
        if (to.origin !== new URL(base).origin) break;
        final = await fetch(to, { signal: AbortSignal.timeout(90_000), headers, redirect: 'manual' });
      }
      const body = await final.text(); const ct = final.headers.get('content-type') || '';
      let kind = r.kind === 'listed' || r.kind === 'unknown' ? (/html/.test(ct) ? 'page' : /json/.test(ct) ? 'api' : 'other') : r.kind;
      const toLogin = to && /log-?in|sign-?in|auth|account/i.test(to.pathname);
      if (!r.expect && (res.status === 401 || res.status === 403 || toLogin)) kind = 'protected';
      const tag = `${res.status}${to ? `->${to.pathname}` : ''} ${secs(t)} ${kb(body.length)} [${kind}${r.from ? ' ' + r.from : ''}]`;
      const ok = r.expect ? res.status === r.expect : kind === 'protected' || final.status < 400;
      report.routes.push({ path: r.path, kind, status: res.status, final: final.status, redirect: to ? to.pathname : null, state: r.probe ? (ok ? PASS : FAIL) : ok ? PASS : FAIL });
      if (!ok) {
        fails++;
        lines.push(`FAIL GET ${r.path} ${tag}${r.probe ? ` (unknown URLs must return 404, not ${res.status})` : r.expect ? ` (expected ${r.expect})` : ''}`);
        await sleep(300);
        const fresh = stripAnsi(srv.text.slice(mark)).split('\n');
        const msg = fresh.find((l) => /^\s*⨯/.test(l)) || fresh.find((l) => ERR_RE.test(l) && !ACCESS_LOG.test(l)) || (body.match(/"(?:message|error|detail)"\s*:\s*"([^"]{0,200})/) || [])[1];
        if (msg) lines.push('  ' + redactText(msg.trim()).slice(0, 220));
        continue;
      }
      if (r.probe) continue;
      if (kind === 'protected') { lines.push(`PROTECTED GET ${r.path} ${tag}: needs auth; set smoke.headers (cookie/authorization of a test account) to check it signed in`); continue; }
      if (to && kind === 'page' && !r.expect) { warns++; lines.push(`WARN GET ${r.path} ${tag}: redirects to ${to.pathname}${to.origin !== new URL(base).origin ? ' (another origin)' : ''}; expected? add it to smoke.routes.exclude or list it with =30x`); }
      else lines.push(`PASS GET ${r.path} ${tag}`);
      if (/text\/html/.test(ct) && final.status < 300) {
        htmlPages.push(to && to.origin === new URL(base).origin ? to.pathname : r.path);
        const w = []; const visible = body.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, '');
        if (!/<html[^>]*\blang=/i.test(body)) w.push('no <html lang>');
        if (/[؀-ۿ]{3,}/.test(visible) && !/<html[^>]*\bdir=["']?rtl/i.test(body)) w.push('Arabic text but <html> is not dir="rtl"');
        if (!/<title>[^<]+<\/title>/i.test(body)) w.push('no <title>');
        if (/lorem ipsum/i.test(visible)) w.push('Lorem ipsum in page');
        if (w.length) { warns++; lines.push(`WARN ${r.path}: ${w.join('; ')}`); }
      }
    } catch (e) { fails++; report.routes.push({ path: r.path, state: FAIL, error: e.message }); lines.push(`FAIL GET ${r.path} ${e.name === 'TimeoutError' ? 'timeout after 90s' : e.message}`); }
  }
  if (P.dynamic.length) lines.push(`NOT_RUN ${P.dynamic.length} dynamic route(s) without test values: ${P.dynamic.slice(0, 4).join(', ')}${P.dynamic.length > 4 ? ' ...' : ''} (add smoke.routes.params, e.g. {"${P.dynamic[0]}": ["${P.dynamic[0].replace(/\[[^\]]+\]|\{[^}]+\}|:[A-Za-z_]\w*/g, '1')}"]})`);
  if (P.skipped.length) lines.push(`NOT_RUN ${P.skipped.length} route(s) over the limit (smoke.routes.max or --max): ${P.skipped.slice(0, 3).join(', ')}...`);

  let browser = null;
  if (a.browser || a.flows) {
    const L = await launchBrowser(root); browser = L.browser;
    if (!browser) { notRun.push('browser'); lines.push(`NOT_RUN browser checks: ${L.why}`); }
  }
  const pages = [...new Set(htmlPages)];
  if (browser && a.browser && pages.length) {
    const VIEW = { phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, tablet: { viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true }, desktop: { viewport: { width: 1280, height: 800 } } };
    const views = [{ view: 'phone', theme: 'light' }, { view: 'phone', theme: 'dark' }, { view: 'desktop', theme: 'light' }, { view: 'desktop', theme: 'dark' }, ...(sc.shotViews || [])];
    const shotPages = Number(a['shots-max'] || sc.shotPages || 3);
    const shots = [];
    for (const [pi, p] of pages.slice(0, 10).entries()) {
      const errs = []; const a11y = []; let failShot = null; let audited = false;
      for (const v of a.shots && pi < shotPages ? views : [views[0]]) {
        const primary = v === views[0];
        const ctx = await browser.newContext({ ...VIEW[v.view], colorScheme: v.theme, locale: v.locale || 'ar-DZ', extraHTTPHeaders: { ...extraHeaders(), ...(sc.headers || {}) } });
        const page = await ctx.newPage();
        if (primary) {
          const push = (m) => { m = redactText(m); if (!allowed(m)) errs.push(m); };
          page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) push((/hydrat/i.test(m.text()) ? 'hydration: ' : 'console: ') + m.text().split('\n')[0].slice(0, 200)); });
          page.on('pageerror', (e) => push((/hydrat/i.test(e.message) ? 'hydration: ' : 'exception: ') + String(e.message).split('\n')[0].slice(0, 200)));
          page.on('response', (r) => { if (r.status() >= 400 && r.url().startsWith(base) && !/__ultron|favicon/.test(r.url())) push(`request ${r.status()} ${r.request().method()} ${r.url().slice(base.length, base.length + 120)}`); });
          page.on('requestfailed', (r) => { const t = (r.failure() || {}).errorText || ''; if (/ABORTED/.test(t)) return; if (r.url().startsWith(base)) push(`request failed ${r.url().slice(base.length, base.length + 100)} ${t}`); });
          page.on('dialog', (d) => { push(`unexpected dialog on load: "${d.message().slice(0, 60)}" (dismissed)`); d.dismiss().catch(() => {}); });
        }
        try {
          const resp = await page.goto(base + p, { waitUntil: 'load', timeout: 90_000 });
          await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});
          if (primary) {
            const now = new URL(page.url()); if (now.pathname !== p && !(resp && resp.status() >= 300)) errs.push(`client-side redirect to ${now.pathname}`);
            const c = await page.evaluate(PAGE_CHECKS);
            if (c.blank) errs.push('blank screen: the page rendered no visible content');
            if (c.broken.length) errs.push(`broken image(s): ${c.broken.slice(0, 3).join(', ')}`);
            if (c.sw > c.cw + 2) errs.push(`layout: horizontal overflow on phone (${c.sw}px > ${c.cw}px${c.wide ? ', widest: ' + c.wide : ''})`);
            if (a.audit) { a11y.push(...await page.evaluate(A11Y), ...await keyboardChecks(page)); report.perf.push([p, await page.evaluate(PERF)]); audited = true; }
            if (errs.length) { const f = path.join(ultronDir(root, 'shots'), `smoke${p.replace(/[^\w]+/g, '-') || '-home'}-fail.png`); await page.screenshot({ path: f }).catch(() => {}); failShot = relPath(process.cwd(), f); }
          }
          if (a.shots && pi < shotPages && shots.length < 16) shots.push({ p, v: `${v.view} ${v.theme}${v.locale ? ' ' + v.locale : ''}`, w: VIEW[v.view].viewport.width, buf: await page.screenshot({ type: 'jpeg', quality: 55 }) });
        } catch (e) { errs.push('navigation failed: ' + e.message.split('\n')[0].slice(0, 160)); }
        await ctx.close();
      }
      const uniq = [...new Set(errs)];
      report.browser.push({ path: p, state: uniq.length ? FAIL : PASS, issues: uniq });
      if (uniq.length) { fails++; lines.push(`FAIL browser ${p}: ${uniq.length} issue(s)`); uniq.slice(0, 5).forEach((e) => lines.push('  ' + e)); if (failShot) lines.push(`  screenshot: ${failShot}`); }
      else lines.push(`PASS browser ${p}`);
      if (a11y.length) {
        const serious = a11y.filter((x) => x[0] === 'serious'); report.a11y.serious += serious.length; report.a11y.info += a11y.length - serious.length;
        const g = new Map(); for (const [sev, rule, who] of a11y) { const k = `${sev}|${rule.replace(/[\d.]+:1/, 'X:1').replace(/\d+x\d+/, 'WxH')}`; if (!g.has(k)) g.set(k, []); g.get(k).push(`${rule.match(/[\d.]+:1|\d+x\d+/)?.[0] || ''} ${who}`.trim()); }
        const bad = serious.length && a.strict;
        if (bad) fails++; else if (serious.length) warns++;
        lines.push(`${bad ? 'FAIL' : serious.length ? 'WARN' : 'INFO'} a11y ${p}: ${serious.length} serious, ${a11y.length - serious.length} info`);
        for (const [k, v] of [...g].sort((x, y) => (x[0].startsWith('serious') ? 0 : 1) - (y[0].startsWith('serious') ? 0 : 1))) { const [sev, rule] = k.split('|'); lines.push(`  ${sev === 'serious' ? '!' : '-'} ${rule} x${v.length}: ${v.slice(0, 3).join(' · ')}`); }
      } else if (a.audit && audited) lines.push(`PASS a11y ${p}: no issues found by the heuristics`);
      else if (a.audit) { notRun.push(`a11y ${p}`); lines.push(`NOT_RUN a11y ${p}: the page did not load`); }
    }
    if (report.perf.length) {
      const enforce = a.prod || a.base;
      for (const [p, m] of report.perf) {
        const over = [];
        if (m.lcp !== null && m.lcp > BUDGET.lcpMs) over.push(`LCP>${BUDGET.lcpMs}ms`); if (m.cls !== null && m.cls > BUDGET.cls) over.push(`CLS>${BUDGET.cls}`);
        if (m.js > BUDGET.jsKB * 1024) over.push(`JS>${BUDGET.jsKB}KB`); if (m.total > BUDGET.totalKB * 1024) over.push(`page>${BUDGET.totalKB}KB`); if (m.requests > BUDGET.requests) over.push(`requests>${BUDGET.requests}`);
        const bad = enforce && over.length;
        if (bad && a.strict) fails++; else if (bad) warns++;
        lines.push(`${bad ? (a.strict ? 'FAIL' : 'WARN') : 'INFO'} perf ${p}: LCP ${m.lcp === null ? 'n/a' : m.lcp + 'ms'} · CLS ${m.cls === null ? 'n/a' : m.cls} · INP n/a (needs real interactions) · JS ${kb(m.js)} · total ${kb(m.total)} · ${m.requests} req${over.length ? ' · over budget: ' + over.join(', ') : ''}${enforce ? '' : ' (dev build: budgets enforced only with --prod or --base)'}`);
        if (m.large.length) lines.push(`  large assets: ${m.large.join(' · ')}`);
        if (m.slow.length) lines.push(`  slow assets: ${m.slow.join(' · ')}`);
      }
    }
    if (shots.length) {
      const cells = shots.map((s) => `<figure><img src="data:image/jpeg;base64,${s.buf.toString('base64')}" style="width:${s.w <= 390 ? 180 : s.w <= 820 ? 300 : 520}px"><figcaption>${s.p} · ${s.v}</figcaption></figure>`).join('');
      const page = await browser.newPage({ viewport: { width: 1480, height: 50 } });
      await page.setContent(`<html><body style="margin:8px;font:12px sans-serif;background:#888"><div style="display:flex;flex-wrap:wrap;gap:8px;align-items:flex-start">${cells}</div><style>figure{margin:0;background:#fff;padding:3px}img{display:block;border:1px solid #333}figcaption{padding:2px}</style></body></html>`);
      const sheet = path.join(ultronDir(root, 'shots'), 'sheet.png');
      await page.screenshot({ path: sheet, fullPage: true }); await page.close();
      lines.push(`shots: ${relPath(process.cwd(), sheet)} (${new Set(shots.map((s) => s.p)).size} page(s), ${shots.length} views, capped at 16): Read this one image to review the UI`);
    }
  } else if (a.browser && !pages.length && browser) lines.push('INFO browser checks: no HTML page answered (API only?)');
  if (a.audit && report.perf.length) lines.push('note: a11y and perf are heuristics, not a WCAG conformance audit or field data');

  if (a.flows) {
    const L = loadFeatures(root);
    const passed = L.ok ? L.list.filter((f) => f.passes && !(Array.isArray(f.platforms) && f.platforms.length && !f.platforms.includes('web'))) : [];
    if (!L.ok) { notRun.push('flows'); lines.push(`NOT_RUN flows: ${L.error}`); }
    else if (!passed.length) lines.push('flows: no passing features yet');
    for (const f of passed) {
      const r = await runFeature({ root, base, feature: f, browser });
      if (r.state === FAIL) {
        fails++; lines.push(...formatResult(r).map((l, i) => (i ? l : l.replace(/^FAIL/, 'FAIL regression'))));
        const reg = recordRegression(root, L, f, { failedStep: r.failedAt, error: r.error, command: 'smoke --flows' });
        report.regressions.push({ id: f.id, failedStep: r.failedAt, error: r.error, likely: reg.likely });
        lines.push(`  REGRESSION recorded for ${f.id} (prior evidence kept)${reg.likely.length ? `; changed since verified: ${reg.likely.slice(0, 5).join(', ')}` : ''}`);
        lines.push(`  next: fix (modes/fix.md), then node .claude/ultron/feat.mjs done ${f.id}`);
      } else if (r.state === NOT_RUN) { notRun.push(`flow ${f.id}`); lines.push(`NOT_RUN flow ${f.id}: ${r.error}`); }
      else lines.push(`PASS flow ${f.id}`);
    }
  }
  if (a.design) {
    const ud = findDesignTool('ud-check.mjs');
    const targets = [...new Set(htmlPages)].slice(0, Number(sc.designMax || 3));
    if (!ud) { notRun.push('design'); lines.push('NOT_RUN design: design/scripts/ud-check.mjs not found (run smoke from the skill, or set ULTRON_SKILL_DIR)'); }
    else if (!targets.length) lines.push('INFO design: no HTML page to review');
    for (const p of ud ? targets : []) {
      const nm = p.replace(/^\/+|\/+$/g, '').replace(/[^\w.-]+/g, '_') || 'home';
      const rep = path.join(ultronDir(root, 'reports'), `design-${nm}.json`);
      const r = await runAsync(process.execPath, [ud, base + p, '--widths', '1280,390', '--dark', '--no-full', '--out', path.join(ultronDir(root, 'shots'), 'design', nm), '--report', rep, ...(a.base ? ['--allow-remote'] : [])], { cwd: root, timeoutMs: 240_000 });
      const j = readJsonc(rep); const s = j && j.summary;
      if (r.code === 3 || !s) { notRun.push(`design ${p}`); lines.push(`NOT_RUN design ${p}: ${(r.out || '').trim().split('\n').pop().slice(0, 160) || 'no report'}`); continue; }
      if (s.fail) fails++; else if (s.warn) warns++;
      lines.push(`${s.fail ? 'FAIL' : s.warn ? 'WARN' : 'PASS'} design ${p}: ${s.fail} fail, ${s.warn} warn, ${s.info} info · report ${relPath(process.cwd(), rep)}`);
      for (const f of [...new Set((j.FAIL || []).map((x) => String(x.message || x.text || x).replace(/\s*\[\d+px, \w+\]$/, '')))].slice(0, 5)) lines.push(`  ! ${f.slice(0, 160)}`);
    }
    if (ud && targets.length) lines.push('note: design checks are heuristics; Read the screenshots in .ultron/shots/design/ for visual judgment');
  }
  if (browser) await browser.close();
  const during = stripAnsi(srv.text.slice(before)).split('\n').filter((l) => ERR_RE.test(l) && !/warn|deprecat|experimental/i.test(l) && !(a.browser && /^\s*\[browser\]/.test(l)) && !/^\s*</.test(l) && !ACCESS_LOG.test(l) && !allowed(l));
  if (during.length) { fails++; lines.push(`FAIL server log: ${during.length} error line(s)`); compress(redactText(during.join('\n')), { maxLines: 6, tail: 1 }).forEach((l) => lines.push('  ' + l)); }
  srv.stop();
  lines.push(`summary: ${report.routes.filter((r) => r.path !== '/__ultron_404_check').length} routes, ${fails} fail, ${warns} warn${notRun.length ? `, NOT_RUN: ${notRun.join(', ')}` : ''}${srv.logFile ? ` · log ${relPath(process.cwd(), srv.logFile)}` : ''}`);
  const partial = P.dynamic.length + P.skipped.length;
  out(fails ? FAIL : notRun.length ? NOT_RUN : PASS, fails ? null : notRun.length ? 'unavailable' : partial ? `partial: ${partial} route(s) not tested` : null);
}

// ---------- entry (after all declarations) ----------
if (a.prod && !a.cmd && !a.base && ['next.config.ts', 'next.config.mjs', 'next.config.js'].some((f) => fs.existsSync(path.join(root, f))) && !fs.existsSync(path.join(root, '.next', 'BUILD_ID'))) {
  lines.push('smoke: no production build yet: run gate.mjs (it builds) first'); out(NOT_RUN, 'unavailable');
} else {
  const cmd = a.base ? `(live ${a.base})` : a.cmd || detectServerCmd(root, { prod: a.prod });
  if (!cmd) { lines.push('smoke: cannot tell how to start the app (no dev/start script, no FastAPI/Flask/Django entry): pass --cmd or --base'); out(NOT_RUN, 'unavailable'); }
  else await run(cmd);
}
