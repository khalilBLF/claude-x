// Acceptance-step engine: runs the human-readable steps of features.json against a running app.
// UI steps drive a headless browser (Playwright from the project or global); HTTP steps share the cookie jar.
//
// NAVIGATION   goto /path · reload · back · forward · open tab /path · switch tab 2 · close tab
// ACTIONS      click T · hover T · fill T = v · select T = v · check T · uncheck T · press Enter · submit T
//              upload T = path/to/file · download T [= name-part] · wait 500 (explicit only)
// STATE        storage local|session key = value · cookie set name = value · theme dark|light · locale ar|en
//              viewport phone|tablet|desktop
// DIALOGS      accept dialog ["text"] · dismiss dialog ["text"]   (arm before the action that opens it)
//              An unexpected dialog is DISMISSED and fails the step (an unexpected confirm never runs an action).
// ASSERTIONS   expect T · expect exact "text" · expect /regex/i · expect no T · expect visible|hidden|enabled|disabled|checked T
//              expect count css:.row = 2 · expect attribute T href = /x · expect url /x · expect url /^\/orders\/\d+/
//              expect title Shop · expect dir rtl · expect dialog "text" · expect cookie name · expect no cookie name
//              expect storage local key = value · expect download "name" · expect request POST /api/orders [-> 201]
// KEYBOARD     tab to T (Tab until T has focus; fails if T is not reachable) · expect focus T · expect focus visible
//              (the focused element shows an outline or ring) · press Shift+Tab | Escape | Enter | Space | ArrowDown
// RTL          check rtl: Arabic text forced left, letter-spacing on Arabic, phone/email/number inputs not LTR, sideways overflow
// HTTP         GET /api/x -> 200 [contains "x"] · POST /api/x {"a":1} -> 201 · header K: v
//              expect status 201 · expect json $.items.length = 2 · expect json $.user.id exists · expect header content-type contains json
// Targets: "text" (smart: button, link, label, placeholder, text) or label:, placeholder:, testid:, css:, text:, alt:, role:button "Name".
// Values: $rand (unique per run), $last.a.b (last JSON response).
// Errors (policy): uncaught exceptions, hydration errors, same-origin 5xx and failed same-origin requests FAIL the step;
// console.error FAILs too unless allowed; 4xx responses are warnings. Allow known errors per feature:
//   "allowErrors": [{ "pattern": "ResizeObserver loop", "reason": "benign browser warning" }]
import fs from 'node:fs';
import path from 'node:path';
import { ultronDir, relPath, readConfig, extraHeaders, PASS, FAIL, NOT_RUN } from './_lib.mjs';
import { redactText } from './_secrets.mjs';

export const VIEW = { phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, tablet: { viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true }, desktop: { viewport: { width: 1280, height: 800 } } };
const unq = (s) => { s = String(s).trim(); return (s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")) ? s.slice(1, -1) : s; };
const asRegex = (s) => { const m = String(s).trim().match(/^\/(.+)\/([gimsuy]*)$/); return m ? new RegExp(m[1], m[2]) : null; };

export function parseStep(raw) {
  const s = String(raw).trim(); let m;
  if (/^check\s+rtl$/i.test(s)) return { kind: 'ui', verb: 'check-rtl' };
  if ((m = s.match(/^(GET|POST|PUT|PATCH|DELETE|HEAD)\s+(\S+)(?:\s+([\[{][\s\S]*[\]}]))?\s*->\s*(\d{3})(?:\s+contains\s+(.+))?$/i)))
    return { kind: 'http', method: m[1].toUpperCase(), url: m[2], body: m[3] || null, status: Number(m[4]), contains: m[5] ? unq(m[5]) : null };
  if ((m = s.match(/^header\s+([\w-]+)\s*:\s*(.*)$/i))) return { kind: 'header', name: m[1], value: m[2].trim() };
  if ((m = s.match(/^expect\s+status\s+(\d{3})$/i))) return { kind: 'check', verb: 'status', value: Number(m[1]) };
  if ((m = s.match(/^expect\s+json\s+(\$\S*)\s+(exists|missing)$/i))) return { kind: 'check', verb: 'json', path: m[1], op: m[2].toLowerCase() };
  if ((m = s.match(/^expect\s+json\s+(\$\S*)\s*(=|contains)\s*(.+)$/i))) return { kind: 'check', verb: 'json', path: m[1], op: m[2].toLowerCase(), value: m[3].trim() };
  if ((m = s.match(/^expect\s+header\s+([\w-]+)\s*(=|contains)\s*(.+)$/i))) return { kind: 'check', verb: 'header', name: m[1].toLowerCase(), op: m[2].toLowerCase(), value: unq(m[3]) };
  if ((m = s.match(/^goto\s+(\S+)$/i))) return { kind: 'ui', verb: 'goto', value: m[1] };
  if ((m = s.match(/^open\s+tab\s+(\S+)$/i))) return { kind: 'ui', verb: 'open-tab', value: m[1] };
  if ((m = s.match(/^switch\s+tab\s+(\d+)$/i))) return { kind: 'ui', verb: 'switch-tab', value: Number(m[1]) };
  if (/^close\s+tab$/i.test(s)) return { kind: 'ui', verb: 'close-tab' };
  if ((m = s.match(/^(fill|select|upload)\s+(.+?)\s+=\s+(.*)$/i))) return { kind: 'ui', verb: m[1].toLowerCase(), target: m[2], value: unq(m[3]) };
  if ((m = s.match(/^download\s+(.+?)(?:\s+=\s+(.*))?$/i))) return { kind: 'ui', verb: 'download', target: m[1], value: m[2] ? unq(m[2]) : null };
  if ((m = s.match(/^(click|check|uncheck|hover|submit)\s+(.+)$/i))) return { kind: 'ui', verb: m[1].toLowerCase(), target: m[2] };
  if ((m = s.match(/^press\s+(.+)$/i))) return { kind: 'ui', verb: 'press', value: unq(m[1]) };
  if ((m = s.match(/^(accept|dismiss)\s+dialog(?:\s+(.+))?$/i))) return { kind: 'ui', verb: 'arm-dialog', action: m[1].toLowerCase(), value: m[2] ? unq(m[2]) : null };
  if ((m = s.match(/^storage\s+(local|session)\s+(\S+)\s*=\s*(.*)$/i))) return { kind: 'ui', verb: 'storage-set', area: m[1].toLowerCase(), key: m[2], value: unq(m[3]) };
  if ((m = s.match(/^cookie\s+set\s+(\S+)\s*=\s*(.*)$/i))) return { kind: 'ui', verb: 'cookie-set', name: m[1], value: unq(m[2]) };
  if ((m = s.match(/^theme\s+(dark|light)$/i))) return { kind: 'ui', verb: 'theme', value: m[1].toLowerCase() };
  if ((m = s.match(/^locale\s+([a-z]{2}(?:-[A-Z]{2})?)$/i))) return { kind: 'ui', verb: 'locale', value: m[1] };
  if ((m = s.match(/^expect\s+url\s+(.+)$/i))) { try { asRegex(m[1]); } catch { return { kind: 'bad', raw: s }; } return { kind: 'ui', verb: 'expect-url', value: m[1].trim() }; }
  if ((m = s.match(/^expect\s+title\s+(.+)$/i))) return { kind: 'ui', verb: 'expect-title', value: unq(m[1]) };
  if ((m = s.match(/^expect\s+dir\s+(rtl|ltr)$/i))) return { kind: 'ui', verb: 'expect-dir', value: m[1].toLowerCase() };
  if (/^expect\s+focus\s+visible$/i.test(s)) return { kind: 'ui', verb: 'expect-focus-visible' };
  if ((m = s.match(/^expect\s+focus\s+(.+)$/i))) return { kind: 'ui', verb: 'expect-focus', target: m[1] };
  if ((m = s.match(/^tab\s+to\s+(.+)$/i))) return { kind: 'ui', verb: 'tab-to', target: m[1] };
  if ((m = s.match(/^expect\s+dialog\s+(.+)$/i))) return { kind: 'ui', verb: 'expect-dialog', value: unq(m[1]) };
  if ((m = s.match(/^expect\s+(no\s+)?cookie\s+(\S+)$/i))) return { kind: 'ui', verb: m[1] ? 'expect-no-cookie' : 'expect-cookie', value: m[2] };
  if ((m = s.match(/^expect\s+storage\s+(local|session)\s+(\S+)\s*=\s*(.*)$/i))) return { kind: 'ui', verb: 'expect-storage', area: m[1].toLowerCase(), key: m[2], value: unq(m[3]) };
  if ((m = s.match(/^expect\s+download\s+(.+)$/i))) return { kind: 'ui', verb: 'expect-download', value: unq(m[1]) };
  if ((m = s.match(/^expect\s+request\s+(GET|POST|PUT|PATCH|DELETE)\s+(\S+)(?:\s*->\s*(\d{3}))?$/i))) return { kind: 'ui', verb: 'expect-request', method: m[1].toUpperCase(), value: m[2], status: m[3] ? Number(m[3]) : null };
  if ((m = s.match(/^expect\s+attribute\s+(.+?)\s+([\w:-]+)\s*=\s*(.*)$/i))) return { kind: 'ui', verb: 'expect-attr', target: m[1], attr: m[2], value: unq(m[3]) };
  if ((m = s.match(/^expect\s+(visible|hidden|enabled|disabled|checked)\s+(.+)$/i))) return { kind: 'ui', verb: 'expect-state', state: m[1].toLowerCase(), target: m[2] };
  if ((m = s.match(/^expect\s+count\s+(.+?)\s+=\s+(\d+)$/i))) return { kind: 'ui', verb: 'expect-count', target: m[1], value: Number(m[2]) };
  if ((m = s.match(/^expect\s+exact\s+(.+)$/i))) return { kind: 'ui', verb: 'expect-exact', value: unq(m[1]) };
  if ((m = s.match(/^expect\s+no\s+(.+)$/i))) return { kind: 'ui', verb: 'expect-no', target: m[1] };
  if ((m = s.match(/^expect\s+(\/.+\/[gimsuy]*)$/i))) { try { asRegex(m[1]); } catch { return { kind: 'bad', raw: s }; } return { kind: 'ui', verb: 'expect-regex', value: m[1] }; } // an invalid pattern fails 'feat check', not mid-run
  if ((m = s.match(/^expect\s+(.+)$/i))) return { kind: 'ui', verb: 'expect', target: m[1] };
  if ((m = s.match(/^wait\s+(\d+)$/i))) return { kind: 'ui', verb: 'wait', value: Number(m[1]) };
  if ((m = s.match(/^viewport\s+(phone|tablet|desktop)$/i))) return { kind: 'ui', verb: 'viewport', value: m[1].toLowerCase() };
  if (/^reload$/i.test(s)) return { kind: 'ui', verb: 'reload' };
  if (/^back$/i.test(s)) return { kind: 'ui', verb: 'back' };
  if (/^forward$/i.test(s)) return { kind: 'ui', verb: 'forward' };
  if (/^screenshot$/i.test(s)) return { kind: 'ui', verb: 'screenshot' };
  return { kind: 'bad', raw: s };
}
export function needsBrowser(steps) { return (steps || []).some((s) => parseStep(s).kind === 'ui'); }

function interp(str, ctx) {
  return String(str).replace(/\$rand\b/g, ctx.rand).replace(/\$last((?:\.[\w-]+|\[\d+\])+)/g, (_, p) => {
    const v = getPath(ctx.last, '$' + p); return v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  });
}
export function getPath(obj, p) {
  const parts = String(p).replace(/^\$\.?/, '').match(/[^.[\]]+|\[\d+\]/g) || [];
  let v = obj;
  for (const k of parts) { if (v == null) return undefined; if (k === 'length' && (Array.isArray(v) || typeof v === 'string')) { v = v.length; continue; } v = k.startsWith('[') ? v[Number(k.slice(1, -1))] : v[k]; }
  return v;
}
const lit = (s) => { try { return JSON.parse(s); } catch { return unq(s); } };

async function locate(page, target, verb, timeout) {
  const t = String(target).trim(); let m;
  if ((m = t.match(/^label:(.+)$/))) return page.getByLabel(unq(m[1])).first();
  if ((m = t.match(/^placeholder:(.+)$/))) return page.getByPlaceholder(unq(m[1])).first();
  if ((m = t.match(/^testid:(.+)$/))) return page.getByTestId(unq(m[1])).first();
  if ((m = t.match(/^css:(.+)$/))) return page.locator(m[1].trim()).first();
  if ((m = t.match(/^text:(.+)$/))) return page.getByText(unq(m[1])).first();
  if ((m = t.match(/^alt:(.+)$/))) return page.getByAltText(unq(m[1])).first();
  if ((m = t.match(/^role:(\w+)(?:[:\s]+(.+))?$/))) return page.getByRole(m[1], m[2] ? { name: unq(m[2]) } : {}).first();
  const name = unq(t);
  const cands = ['fill', 'select', 'upload'].includes(verb)
    ? [page.getByLabel(name), page.getByPlaceholder(name), page.getByRole('textbox', { name }), page.getByRole('combobox', { name })]
    : verb === 'check' || verb === 'uncheck'
      ? [page.getByLabel(name), page.getByRole('checkbox', { name }), page.getByText(name)]
      : ['click', 'hover', 'download', 'submit'].includes(verb)
        ? [page.getByRole('button', { name }), page.getByRole('link', { name }), page.getByRole('menuitem', { name }), page.getByRole('tab', { name }), page.getByLabel(name), page.getByText(name)]
        : [page.getByText(name), page.getByRole('heading', { name }), page.getByLabel(name)];
  const any = cands.reduce((acc, c) => (acc ? acc.or(c) : c), null).first();
  if (verb !== 'expect-no' && verb !== 'expect-state') await any.waitFor({ state: 'visible', timeout }).catch(() => {});
  for (const c of cands) { try { if (await c.first().isVisible()) return c.first(); } catch {} }
  return any;
}

async function snapshot(page) {
  try {
    return await page.evaluate(() => {
      const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
      const txt = (el) => (el.getAttribute('aria-label') || el.innerText || el.value || el.getAttribute('title') || '').trim().replace(/\s+/g, ' ').slice(0, 40);
      const pick = (sel, n) => [...document.querySelectorAll(sel)].filter(vis).map(txt).filter(Boolean).slice(0, n);
      const inputs = [...document.querySelectorAll('input,textarea,select')].filter(vis).slice(0, 8).map((el) => String((el.labels && el.labels[0] && el.labels[0].innerText) || el.getAttribute('aria-label') || el.placeholder || el.name || el.type).trim().slice(0, 30));
      const alerts = pick('[role=alert],[aria-live],.error,.alert,[data-error]', 3);
      const body = (document.body && document.body.innerText || '').trim();
      return [`url ${location.pathname}${location.search} | title "${document.title.slice(0, 50)}"${body.length === 0 && !document.querySelector('img,svg,canvas,video,input') ? ' | PAGE LOOKS BLANK' : ''}`,
        `headings: ${pick('h1,h2,h3', 5).join(' | ') || '-'}`, `buttons: ${pick('button,[role=button],input[type=submit]', 8).join(' | ') || '-'}`,
        `links: ${pick('a[href]', 8).join(' | ') || '-'}`, `inputs: ${inputs.join(' | ') || '-'}`, alerts.length ? `alerts: ${alerts.join(' | ')}` : ''].filter(Boolean);
    });
  } catch (e) { return [`(no page snapshot: ${e.message.split('\n')[0]})`]; }
}

// Run one feature under one profile. Returns a verdict-style result:
// { id, profile, state: PASS|FAIL|NOT_RUN, reason, failedAt, step, error, snapshot, shot, warnings, errors, dialogs, n, ms }
export async function runFeature({ root, base, feature, browser, profile = {}, timeoutMs, serverTail }) {
  if (Array.isArray(feature.platforms) && feature.platforms.length && !feature.platforms.includes('web')) return { id: feature.id, title: feature.title, state: NOT_RUN, reason: 'not_applicable', error: 'mobile-only feature: proven on a device by mobile.mjs, not by web flows', ms: 0 };
  const cfg = readConfig(root);
  const fcfg = cfg.flow || {};
  timeoutMs = timeoutMs || (fcfg.stepTimeoutSec ? fcfg.stepTimeoutSec * 1000 : 10_000);
  const pol = { exceptions: 'fail', console: 'fail', http5xx: 'fail', http4xx: 'warn', requestFailed: 'fail', ...(fcfg.errors || {}) };
  const allow = [...(fcfg.allowErrors || []), ...(feature.allowErrors || [])].filter((x) => x && x.pattern && x.reason).map((x) => { try { return new RegExp(x.pattern, 'i'); } catch { return null; } }).filter(Boolean); // invalid patterns are reported by 'feat check'
  const steps = [...(feature.before || []).map((s) => ({ s, phase: 'before' })), ...(feature.steps || []).map((s) => ({ s, phase: 'steps' }))];
  const after = feature.after || [];
  const prof = { view: 'phone', theme: 'light', locale: 'ar-DZ', ...(fcfg.profile || {}), ...profile };
  const res = { id: feature.id, profile: `${prof.view}/${prof.theme}/${prof.locale}`, state: PASS, reason: null, n: (feature.steps || []).length, warnings: [], errors: [], network: [], dialogs: [], t0: Date.now() };
  if (!(feature.steps || []).length) return { ...res, state: NOT_RUN, reason: 'empty', error: 'feature has no acceptance steps' };
  if (!browser && [...steps.map((x) => x.s), ...after].some((s) => parseStep(s).kind === 'ui')) return { ...res, state: NOT_RUN, reason: 'unavailable', error: 'UI steps need a browser (install playwright in the project, or globally)' };
  const ctx = { rand: Date.now().toString(36) + Math.floor(Math.random() * 1e4), last: null, lastResp: null, headers: {}, jar: new Map() };
  let context = null; const pages = []; let page = null; let armed = null; let unexpected = null; let downloads = []; let reqLog = []; let inflight = 0;
  const allowed = (msg) => allow.some((re) => re.test(msg));
  const onErr = (kind, msg, policy) => { const m = redactText(String(msg)).split('\n')[0].slice(0, 200); if (allowed(m)) return; if (policy === 'fail') res.errors.push(`${kind}: ${m}`); else if (policy === 'warn') res.warnings.push(`${kind}: ${m}`); };
  const wire = (p) => {
    p.setDefaultTimeout(timeoutMs);
    p.on('pageerror', (e) => onErr(/hydrat/i.test(e.message) ? 'hydration' : 'exception', e.message, pol.exceptions));
    p.on('console', (m) => { if (m.type() !== 'error') return; const t = m.text(); if (/Failed to load resource/i.test(t)) return; onErr(/hydrat/i.test(t) ? 'hydration' : 'console', t, /hydrat/i.test(t) ? pol.exceptions : pol.console); });
    p.on('request', (r) => { if (r.url().startsWith(base)) inflight++; });
    p.on('requestfinished', (r) => { if (r.url().startsWith(base)) inflight = Math.max(0, inflight - 1); });
    p.on('requestfailed', (r) => {
      if (r.url().startsWith(base)) inflight = Math.max(0, inflight - 1);
      const t = (r.failure() || {}).errorText || '';
      if (/ERR_ABORTED|NS_BINDING_ABORTED/.test(t)) return;
      if (r.url().startsWith(base)) onErr('request failed', `${r.method()} ${r.url().slice(base.length)} ${t}`, pol.requestFailed);
      else res.warnings.push(`external request blocked: ${r.url().slice(0, 80)} ${t}`);
    });
    p.on('response', (r) => {
      const u = r.url(); const st = r.status();
      if (u.startsWith(base)) reqLog.push({ method: r.request().method(), path: u.slice(base.length), status: st });
      if (u.startsWith(base) && st >= 500) onErr(`HTTP ${st}`, `${r.request().method()} ${u.slice(base.length)}`, pol.http5xx);
      else if (u.startsWith(base) && st >= 400 && !/favicon/.test(u)) { const msg = `${r.request().method()} ${u.slice(base.length)}`; if (!allowed(msg)) { res.network.push(`${st} ${msg}`); if (pol.http4xx === 'fail') res.errors.push(`HTTP ${st}: ${msg}`); } }
    });
    p.on('dialog', async (d) => {
      const msg = d.message(); const ok = armed && (!armed.text || msg.includes(armed.text));
      if (ok) { res.dialogs.push(`${armed.action}ed: ${msg}`); const a = armed.action; armed = null; await (a === 'accept' ? d.accept() : d.dismiss()).catch(() => {}); }
      else { res.dialogs.push(`dismissed (unexpected): ${msg}`); unexpected = msg; await d.dismiss().catch(() => {}); }
    });
    p.on('download', (dl) => downloads.push(dl));
  };
  const openContext = async (keepCookies = false) => {
    const state = keepCookies && context ? await context.storageState().catch(() => undefined) : undefined;
    if (context) await context.close().catch(() => {});
    context = await browser.newContext({ ...VIEW[prof.view], extraHTTPHeaders: extraHeaders(), baseURL: base, locale: prof.locale, colorScheme: prof.theme, acceptDownloads: true, storageState: state });
    pages.length = 0; page = await context.newPage(); wire(page); pages.push(page);
  };
  // Wait for the app to settle: navigation done and no same-origin request in flight for 150 ms (bounded).
  const settle = async (maxMs = 5000) => {
    await page.waitForLoadState('load', { timeout: maxMs }).catch(() => {});
    const t = Date.now(); let quietSince = 0;
    while (Date.now() - t < maxMs) { if (inflight === 0) { if (!quietSince) quietSince = Date.now(); if (Date.now() - quietSince >= 150) break; } else quietSince = 0; await new Promise((r) => setTimeout(r, 25)); }
  };
  const fail = async (i, phase, raw, msg) => {
    res.state = FAIL; res.failedAt = phase === 'steps' ? i : `${phase} ${i}`; res.step = raw; res.error = redactText(msg);
    if (page) {
      res.snapshot = await snapshot(page);
      const f = path.join(ultronDir(root, 'shots'), `${feature.id}-${prof.view}-${prof.theme}-fail.png`);
      try { await page.screenshot({ path: f }); res.shot = relPath(process.cwd(), f); } catch {}
    }
    if (serverTail) res.server = serverTail().slice(0, 4);
  };
  const httpStep = async (st) => {
    const body = st.body ? interp(st.body, ctx) : undefined;
    const url = base + interp(st.url, ctx);
    let status, text, headers;
    if (context) { // share cookies with the browser session
      const r = await context.request.fetch(url, { method: st.method, data: body, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...ctx.headers }, maxRedirects: 0, failOnStatusCode: false, timeout: 60_000 });
      status = r.status(); text = await r.text(); headers = r.headers();
    } else {
      const cookie = [...ctx.jar].map(([k, v]) => `${k}=${v}`).join('; ');
      const r = await fetch(url, { method: st.method, body, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...ctx.headers }, redirect: 'manual', signal: AbortSignal.timeout(60_000) });
      status = r.status; text = await r.text(); headers = Object.fromEntries(r.headers);
      for (const c of (r.headers.getSetCookie ? r.headers.getSetCookie() : [])) { const [kv] = c.split(';'); const k = kv.indexOf('='); if (k > 0) ctx.jar.set(kv.slice(0, k).trim(), kv.slice(k + 1).trim()); }
    }
    try { ctx.last = JSON.parse(text); } catch { ctx.last = text; }
    ctx.lastResp = { status, headers, text };
    if (status !== st.status) throw new Error(`expected HTTP ${st.status}, got ${status}: ${text.replace(/\s+/g, ' ').slice(0, 160)}`);
    if (st.contains && !text.includes(interp(st.contains, ctx))) throw new Error(`response lacks "${st.contains}": ${text.replace(/\s+/g, ' ').slice(0, 160)}`);
  };
  const runStep = async (raw) => {
    const st = parseStep(raw);
    if (st.kind === 'bad') throw new Error('cannot parse this step (see the step syntax at the top of kit/_flow.mjs)');
    if (st.kind === 'header') { ctx.headers[st.name] = interp(st.value, ctx); return; }
    if (st.kind === 'http') return httpStep(st);
    if (st.kind === 'check') {
      if (!ctx.lastResp) throw new Error('no HTTP response yet: put an HTTP step before this check');
      if (st.verb === 'status' && ctx.lastResp.status !== st.value) throw new Error(`status is ${ctx.lastResp.status}`);
      if (st.verb === 'header') { const h = String(ctx.lastResp.headers[st.name] ?? ''); if (st.op === '=' ? h !== st.value : !h.includes(st.value)) throw new Error(`header ${st.name} is "${h}"`); }
      if (st.verb === 'json') {
        const v = getPath(ctx.last, st.path);
        if (st.op === 'exists' && v === undefined) throw new Error(`${st.path} does not exist`);
        if (st.op === 'missing' && v !== undefined) throw new Error(`${st.path} exists (${JSON.stringify(v).slice(0, 60)})`);
        if (st.op === '=' && JSON.stringify(v) !== JSON.stringify(lit(interp(st.value, ctx)))) throw new Error(`${st.path} is ${JSON.stringify(v)}`);
        if (st.op === 'contains' && !JSON.stringify(v ?? '').includes(unq(interp(st.value, ctx)))) throw new Error(`${st.path} is ${JSON.stringify(v).slice(0, 80)}`);
      }
      return;
    }
    if (!page) await openContext();
    const v = st.value !== undefined && st.value !== null && typeof st.value === 'string' ? interp(st.value, ctx) : st.value;
    switch (st.verb) {
      case 'viewport': prof.view = v; await openContext(true); break;
      case 'theme': prof.theme = v; await page.emulateMedia({ colorScheme: v }); break;
      case 'locale': prof.locale = v; await openContext(true); break;
      case 'goto': reqLog = []; await page.goto(v, { waitUntil: 'load', timeout: 90_000 }); await settle(); break;
      case 'reload': await page.reload({ waitUntil: 'load' }); await settle(); break;
      case 'back': await page.goBack({ waitUntil: 'load' }); await settle(); break;
      case 'forward': await page.goForward({ waitUntil: 'load' }); await settle(); break;
      case 'open-tab': { const p = await context.newPage(); wire(p); pages.push(p); page = p; await page.goto(v, { waitUntil: 'load', timeout: 90_000 }); await settle(); break; }
      case 'switch-tab': { if (!pages[v - 1]) throw new Error(`no tab ${v} (open tabs: ${pages.length})`); page = pages[v - 1]; await page.bringToFront(); break; }
      case 'close-tab': { await page.close(); pages.splice(pages.indexOf(page), 1); page = pages[pages.length - 1]; if (!page) throw new Error('closed the last tab'); break; }
      case 'click': reqLog = []; await (await locate(page, st.target, 'click', timeoutMs)).click(); await settle(); break;
      case 'hover': await (await locate(page, st.target, 'hover', timeoutMs)).hover(); break;
      case 'fill': await (await locate(page, st.target, 'fill', timeoutMs)).fill(v); break;
      case 'select': { const l = await locate(page, st.target, 'select', timeoutMs); await l.selectOption({ label: v }).catch(() => l.selectOption(v)); break; }
      case 'check': await (await locate(page, st.target, 'check', timeoutMs)).check(); break;
      case 'uncheck': await (await locate(page, st.target, 'check', timeoutMs)).uncheck(); break;
      case 'press': reqLog = []; await page.keyboard.press(v); await settle(); break;
      case 'submit': { reqLog = []; const l = await locate(page, st.target, 'submit', timeoutMs); const isForm = await l.evaluate((el) => el.tagName === 'FORM').catch(() => false); if (isForm) await l.evaluate((f) => f.requestSubmit()); else { await l.focus(); await page.keyboard.press('Enter'); } await settle(); break; }
      case 'upload': { const f = path.resolve(root, v); if (!fs.existsSync(f)) throw new Error(`upload file not found: ${v} (paths are relative to the project root)`); await (await locate(page, st.target, 'upload', timeoutMs)).setInputFiles(f); break; }
      case 'download': { const before = downloads.length; const wait = page.waitForEvent('download', { timeout: timeoutMs }); await (await locate(page, st.target, 'download', timeoutMs)).click(); const dl = await wait.catch(() => null); if (!dl && downloads.length === before) throw new Error('no download started'); const d = dl || downloads[downloads.length - 1]; const dest = path.join(ultronDir(root, 'downloads'), d.suggestedFilename()); await d.saveAs(dest).catch(() => {}); if (v && !d.suggestedFilename().includes(v)) throw new Error(`downloaded "${d.suggestedFilename()}"`); break; }
      case 'arm-dialog': armed = { action: st.action, text: v }; break;
      case 'storage-set': await page.evaluate(([a, k, val]) => (a === 'local' ? localStorage : sessionStorage).setItem(k, val), [st.area, st.key, v]); break;
      case 'cookie-set': await context.addCookies([{ name: st.name, value: v, url: base }]); break;
      case 'wait': await page.waitForTimeout(Math.min(v, 15_000)); break;
      case 'screenshot': { const f = path.join(ultronDir(root, 'shots'), `${feature.id}-step.png`); await page.screenshot({ path: f }); res.warnings.push('screenshot ' + relPath(process.cwd(), f)); break; }
      case 'expect': await (await locate(page, interp(st.target, ctx), 'expect', timeoutMs)).waitFor({ state: 'visible', timeout: timeoutMs }); break;
      case 'expect-exact': await page.getByText(v, { exact: true }).first().waitFor({ state: 'visible', timeout: timeoutMs }); break;
      case 'expect-regex': { const re = asRegex(v); const t0 = Date.now(); let txt = ''; while (Date.now() - t0 < timeoutMs) { txt = await page.evaluate(() => document.body.innerText).catch(() => ''); if (re.test(txt)) break; await page.waitForTimeout(100); } if (!re.test(txt)) throw new Error(`page text does not match ${v}`); break; }
      case 'expect-no': { await settle(1500); const loc = await locate(page, interp(st.target, ctx), 'expect-no', timeoutMs); if (await loc.isVisible().catch(() => false)) throw new Error('is visible but should not be'); break; }
      case 'expect-state': { const loc = await locate(page, st.target, 'expect-state', timeoutMs); const t0 = Date.now(); const chk = async () => ({ visible: () => loc.isVisible(), hidden: async () => !(await loc.isVisible()), enabled: () => loc.isEnabled(), disabled: () => loc.isDisabled(), checked: () => loc.isChecked() })[st.state]().catch(() => st.state === 'hidden'); let okk = await chk(); while (!okk && Date.now() - t0 < timeoutMs) { await page.waitForTimeout(100); okk = await chk(); } if (!okk) throw new Error(`is not ${st.state}`); break; }
      case 'expect-attr': { const val = await (await locate(page, st.target, 'expect', timeoutMs)).getAttribute(st.attr); if (String(val) !== v && !(asRegex(v) && asRegex(v).test(String(val)))) throw new Error(`${st.attr} is "${val}"`); break; }
      case 'expect-url': { const re = asRegex(v); const test = () => { const u = page.url(); const p = u.startsWith(base) ? u.slice(base.length) : u; return re ? re.test(p) : u.includes(v); }; const t0 = Date.now(); while (!test() && Date.now() - t0 < timeoutMs) await page.waitForTimeout(100); if (!test()) throw new Error(`url is ${page.url()}`); break; }
      case 'expect-title': { const t = await page.title(); if (!t.includes(v)) throw new Error(`title is "${t}"`); break; }
      case 'expect-focus': { const loc = await locate(page, st.target, 'click', timeoutMs); const ok = await loc.evaluate((el) => el === document.activeElement || el.contains(document.activeElement)).catch(() => false); if (!ok) { const f = await page.evaluate(() => { const e = document.activeElement; return e ? `${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''} "${(e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 40)}"` : 'nothing'; }); throw new Error(`focus is on ${f}`); } break; }
      case 'tab-to': { const loc = await locate(page, st.target, 'click', timeoutMs); let reached = false; let n = 0; const seen = [];
        for (; n < 60 && !reached; n++) { await page.keyboard.press('Tab'); reached = await loc.evaluate((el) => el === document.activeElement || el.contains(document.activeElement)).catch(() => false); if (!reached) seen.push(await page.evaluate(() => { const e = document.activeElement; return e && e !== document.body ? (e.getAttribute('aria-label') || e.textContent || e.tagName).trim().slice(0, 24) : 'body'; })); }
        if (!reached) throw new Error(`not reachable with Tab in ${n} presses (keyboard users cannot get there); focus went: ${seen.slice(0, 8).join(' → ')}`); break; }
      case 'expect-focus-visible': { const r = await page.evaluate(() => { const e = document.activeElement; if (!e || e === document.body) return 'nothing has focus'; const cs = getComputedStyle(e); const ring = (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) || (cs.boxShadow && cs.boxShadow !== 'none'); return ring ? '' : `${e.tagName.toLowerCase()} "${(e.textContent || '').trim().slice(0, 30)}" has focus but no visible outline or ring`; }); if (r) throw new Error(r); break; }
      case 'check-rtl': { const issues = await page.evaluate(() => {
          const AR = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/; const out = [];
          const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
          for (const e of document.querySelectorAll('body *')) {
            if (out.length > 12 || !vis(e)) continue;
            const own = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim();
            if (!own || !AR.test(own)) continue;
            const cs = getComputedStyle(e);
            if (cs.textAlign === 'left' && cs.direction === 'rtl') out.push(`Arabic text forced left: ${e.tagName.toLowerCase()} "${own.slice(0, 30)}" (use text-align: start)`);
            if (cs.letterSpacing !== 'normal' && parseFloat(cs.letterSpacing) !== 0) out.push(`letter-spacing ${cs.letterSpacing} on Arabic text breaks letter joining: "${own.slice(0, 30)}"`);
            if (cs.direction === 'ltr' && document.documentElement.dir === 'rtl') out.push(`Arabic text inside an LTR box: ${e.tagName.toLowerCase()} "${own.slice(0, 30)}"`);
          }
          for (const i of document.querySelectorAll('input[type=tel],input[type=email],input[type=url],input[type=number],input[inputmode=numeric],input[inputmode=tel]')) {
            if (vis(i) && getComputedStyle(i).direction === 'rtl') out.push(`${i.type || i.inputMode} input "${i.name || i.id || i.placeholder || ''}" is RTL: give it dir="ltr" (numbers and emails display reversed otherwise)`);
          }
          if (document.documentElement.scrollWidth > window.innerWidth + 2) out.push(`page scrolls sideways (${document.documentElement.scrollWidth}px > ${window.innerWidth}px): often a physical left/right offset`);
          return out; });
        if (issues.length) throw new Error(`RTL problems: ${issues.slice(0, 6).join(' | ')}${issues.length > 6 ? ` (+${issues.length - 6})` : ''}`); break; }
      case 'expect-dir': { const d = await page.evaluate(() => document.documentElement.dir || getComputedStyle(document.documentElement).direction); if (d !== v) throw new Error(`document direction is "${d}"`); break; }
      case 'expect-dialog': { const t0 = Date.now(); const seen = () => res.dialogs.some((d) => d.includes(v)); while (!seen() && Date.now() - t0 < timeoutMs) await page.waitForTimeout(100); if (!seen()) throw new Error(`no dialog with that text (seen: ${res.dialogs.join(' | ') || 'none'})`); if (unexpected && unexpected.includes(v)) unexpected = null; break; }
      case 'expect-cookie': case 'expect-no-cookie': { const c = (await context.cookies()).some((x) => x.name === v); if (st.verb === 'expect-cookie' ? !c : c) throw new Error(`cookie ${v} is ${c ? 'present' : 'missing'}`); break; }
      case 'expect-storage': { const val = await page.evaluate(([a, k]) => (a === 'local' ? localStorage : sessionStorage).getItem(k), [st.area, st.key]); if (val !== v) throw new Error(`${st.area}Storage ${st.key} is ${JSON.stringify(val)}`); break; }
      case 'expect-download': if (!downloads.some((d) => d.suggestedFilename().includes(v))) throw new Error(`no download named like "${v}" (got: ${downloads.map((d) => d.suggestedFilename()).join(', ') || 'none'})`); break;
      case 'expect-request': { await settle(); const hit = reqLog.find((r) => r.method === st.method && r.path.split('?')[0].includes(v)); if (!hit) throw new Error(`no ${st.method} ${v} since the last action (saw: ${reqLog.slice(-4).map((r) => `${r.method} ${r.path} ${r.status}`).join(', ') || 'none'})`); if (st.status && hit.status !== st.status) throw new Error(`${st.method} ${v} returned ${hit.status}`); break; }
      case 'expect-count': { const t = st.target.trim(); const n = /^css:/.test(t) ? await page.locator(t.slice(4).trim()).count() : /^testid:/.test(t) ? await page.getByTestId(unq(t.slice(7))).count() : await page.getByText(unq(t.replace(/^text:/, ''))).count(); if (n !== st.value) throw new Error(`count is ${n}`); break; }
    }
  };
  try {
    for (const [i, { s, phase }] of steps.entries()) {
      const idx = phase === 'steps' ? i - (feature.before || []).length + 1 : i + 1;
      try { await runStep(s); } catch (e) { await fail(idx, phase, s, String(e.message || e).split('\n')[0].replace(/\s+/g, ' ').slice(0, 220)); break; }
      if (unexpected) { await fail(idx, phase, s, `unexpected dialog "${unexpected.slice(0, 80)}" was dismissed; if it is expected, add 'accept dialog "${unexpected.slice(0, 30)}"' (or dismiss) before the action`); break; }
      if (res.errors.length) { await fail(idx, phase, s, `runtime error after this step: ${res.errors[0]}${res.errors.length > 1 ? ` (+${res.errors.length - 1} more)` : ''}`); break; }
    }
    if (res.state === PASS && armed) await fail(res.n, 'steps', '(end)', `armed ${armed.action} dialog${armed.text ? ` "${armed.text}"` : ''} never appeared`);
  } finally {
    for (const s of after) { try { await runStep(s); } catch (e) { res.warnings.push(`cleanup step "${s}" failed: ${String(e.message).split('\n')[0].slice(0, 100)}`); } }
    if (context) await context.close().catch(() => {});
  }
  res.ms = Date.now() - res.t0;
  return res;
}

export function formatResult(r) {
  const lines = [];
  const tag = r.profile && r.profile !== 'phone/light/ar-DZ' ? ` [${r.profile}]` : '';
  if (r.state === PASS) lines.push(`PASS ${r.id}${tag} (${r.n} steps, ${(r.ms / 1000).toFixed(1)}s)${r.warnings.length ? ` · ${r.warnings.length} warning(s)` : ''}`);
  else if (r.state === NOT_RUN) lines.push(`NOT_RUN ${r.id}${tag} (${r.reason}): ${r.error}`);
  else {
    lines.push(`FAIL ${r.id}${tag} at step ${r.failedAt}: ${r.step}`);
    lines.push(`  error: ${r.error}`);
    for (const s of r.snapshot || []) lines.push('  ' + s);
    if (r.network && r.network.length) lines.push(`  network: ${r.network.slice(-3).join(' | ')}`);
    if (r.server && r.server.length) lines.push(`  server: ${r.server.join(' | ').slice(0, 300)}`);
    if (r.shot) lines.push(`  screenshot: ${r.shot}`);
  }
  for (const w of r.warnings.slice(0, 3)) lines.push('  warn ' + w);
  if (r.dialogs.length) lines.push(`  dialogs: ${r.dialogs.slice(0, 3).join(' | ')}`);
  if (r.state !== PASS && r.warnings.some((w) => /ERR_(TUNNEL_CONNECTION_FAILED|NAME_NOT_RESOLVED|INTERNET_DISCONNECTED|PROXY_CONNECTION_FAILED)|external request blocked/.test(w)))
    lines.push('  hint: external resources (CDN, fonts, APIs) were blocked by the network: environment issue, not your code; self-host the asset or test online');
  return lines;
}
// Back-compat for v4 callers.
export function loadFeatures(root, ids) {
  const f = path.join(root, 'features.json');
  if (!fs.existsSync(f)) return { error: 'no features.json' };
  let doc; try { doc = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return { error: 'features.json is not valid JSON: ' + e.message }; }
  const list = Array.isArray(doc) ? doc : doc.features || [];
  const pick = ids && ids.length ? list.filter((x) => ids.includes(x.id)) : list;
  return { doc, list, pick };
}
