#!/usr/bin/env node
// API contract and robustness test from an OpenAPI 3 spec: responses must match the documented status codes and
// schemas, secured operations must refuse anonymous calls, and hostile input must get a 4xx, never a 5xx.
// Usage: node api.mjs [dir] [--spec openapi.json|/openapi.json] [--base URL] [--allow-remote] [--read-only]
//                    [--include-delete] [--header "Authorization: Bearer test"] [--max 400] [--cmd "..."] [--dev] [--json]
// Spec: --spec (file or app path), else openapi.json|yaml / swagger.json in the project (root, docs/, public/, api/),
// else served by the app at /openapi.json, /api/openapi.json, /swagger.json, /api-docs, /docs/openapi.json (FastAPI default).
// YAML specs need the project's "yaml" or "js-yaml" package. Config "api": { "spec": "...", "headers": {...}, "skip": ["POST /api/pay"] }
// Per operation (DELETE only with --include-delete; mutations only against local apps unless --allow-remote):
//   contract  documented status, JSON body valid against the response schema ($ref, type, required, enum, items, bounds)
//   auth      an operation with security requirements must answer 401/403 without credentials (2xx = FAIL)
//   fuzz      bodies with missing required fields, wrong types, invalid JSON, 20k-char strings, injection and RTL/emoji text,
//             zero/negative/huge/extreme numbers per numeric field: any 5xx = FAIL; a 2xx for clearly invalid input = WARN (validation missing);
//             a raw <script> echoed in an HTML response = WARN (reflected XSS)
// Use test data and a disposable database: fuzzing creates records.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { parseArgs, findRoot, readConfig, ultronDir, relPath, writeState, extraHeaders, PASS, FAIL, NOT_RUN, verdict, fmtVerdict } from './_lib.mjs';
import { openApp } from './_app.mjs';

const a = parseArgs(process.argv.slice(2), ['json', 'allow-remote', 'read-only', 'include-delete', 'dev']);
const root = path.resolve(a._[0] || findRoot());
const ac = readConfig(root).api || {};
const say = (s) => { if (!a.json) console.log(s); };
const MAX = Number(a.max || ac.max || 400);
const headers = { ...extraHeaders(), ...(ac.headers || {}) };
for (const h of [].concat(a.header || [])) { const i = String(h).indexOf(':'); if (i > 0) headers[h.slice(0, i).trim()] = h.slice(i + 1).trim(); }
const hasAuth = Object.keys(headers).some((h) => /^(authorization|cookie|x-api-key)$/i.test(h));
const skip = new Set(ac.skip || []);

function finish(v, extra = {}) {
  const report = { at: new Date().toISOString(), verdict: v, ...extra };
  fs.writeFileSync(path.join(ultronDir(root, 'reports'), 'api.json'), JSON.stringify(report, null, 1));
  writeState(root, { lastApi: { at: report.at, verdict: v } });
  if (a.json) console.log(JSON.stringify(report)); else say(`api: ${fmtVerdict(v)}${v.detail ? ` · ${v.detail}` : ''}`);
  process.exit(v.state === PASS ? 0 : v.state === FAIL ? 1 : 2);
}

// ---------- spec loading ----------
function parseSpecText(text, name) {
  if (/^\s*\{/.test(text)) return JSON.parse(text);
  const req = createRequire(path.join(root, 'package.json'));
  for (const mod of ['yaml', 'js-yaml']) { try { const y = req(mod); return mod === 'yaml' ? y.parse(text) : y.load(text); } catch { /* next */ } }
  throw new Error(`${name} is YAML: install "yaml" in the project or convert the spec to JSON`);
}
function localSpec() {
  const want = a.spec || ac.spec;
  if (want && !String(want).startsWith('/')) return path.resolve(root, want);
  if (want) return null;
  for (const d of ['', 'docs', 'public', 'api', 'spec', 'openapi']) for (const f of ['openapi.json', 'openapi.yaml', 'openapi.yml', 'swagger.json']) { const p = path.join(root, d, f); if (fs.existsSync(p)) return p; }
  return null;
}

// ---------- schema helpers ----------
let SPEC = null;
const deref = (s, seen = 0) => { if (s && s.$ref && seen < 20) { const parts = s.$ref.replace(/^#\//, '').split('/').map((x) => x.replace(/~1/g, '/').replace(/~0/g, '~')); let cur = SPEC; for (const p of parts) cur = cur && cur[p]; return deref(cur || {}, seen + 1); } return s || {}; };
const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
function validate(schema, v, at = '$', errs = [], depth = 0) {
  const s = deref(schema); if (depth > 30 || errs.length > 5) return errs;
  if (s.allOf) for (const x of s.allOf) validate(x, v, at, errs, depth + 1);
  if (s.oneOf || s.anyOf) { const opts = s.oneOf || s.anyOf; if (!opts.some((x) => validate(x, v, at, [], depth + 1).length === 0)) errs.push(`${at}: matches none of ${s.oneOf ? 'oneOf' : 'anyOf'}`); return errs; }
  if (v === null && (s.nullable || (Array.isArray(s.type) && s.type.includes('null')))) return errs;
  const types = [].concat(s.type || []);
  if (types.length) { const t = typeOf(v); if (!types.includes(t) && !(t === 'integer' && types.includes('number'))) { errs.push(`${at}: expected ${types.join('|')}, got ${t}`); return errs; } }
  if (s.enum && !s.enum.some((e) => JSON.stringify(e) === JSON.stringify(v))) errs.push(`${at}: ${JSON.stringify(v)} not in enum`);
  if (typeof v === 'string') { if (s.minLength != null && v.length < s.minLength) errs.push(`${at}: shorter than ${s.minLength}`); if (s.maxLength != null && v.length > s.maxLength) errs.push(`${at}: longer than ${s.maxLength}`); }
  if (typeof v === 'number') { if (s.minimum != null && v < s.minimum) errs.push(`${at}: below ${s.minimum}`); if (s.maximum != null && v > s.maximum) errs.push(`${at}: above ${s.maximum}`); }
  if (Array.isArray(v) && s.items) v.slice(0, 20).forEach((x, i) => validate(s.items, x, `${at}[${i}]`, errs, depth + 1));
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    for (const r of s.required || []) if (!(r in v)) errs.push(`${at}: missing required "${r}"`);
    for (const [k, ps] of Object.entries(s.properties || {})) if (k in v) validate(ps, v[k], `${at}.${k}`, errs, depth + 1);
    if (s.additionalProperties === false) for (const k of Object.keys(v)) if (!(s.properties || {})[k]) errs.push(`${at}: unexpected property "${k}"`);
  }
  return errs;
}
function sample(schema, depth = 0) {
  const s = deref(schema);
  if (s.example !== undefined) return s.example; if (s.default !== undefined) return s.default; if (s.enum) return s.enum[0]; if (s.const !== undefined) return s.const;
  if (s.allOf) return Object.assign({}, ...s.allOf.map((x) => sample(x, depth + 1)));
  if (s.oneOf || s.anyOf) return sample((s.oneOf || s.anyOf)[0], depth + 1);
  const t = [].concat(s.type || (s.properties ? 'object' : 'string')).find((x) => x !== 'null');
  if (t === 'object') { const o = {}; if (depth < 6) for (const [k, ps] of Object.entries(s.properties || {})) if ((s.required || []).includes(k) || Object.keys(o).length < 8) o[k] = sample(ps, depth + 1); return o; }
  if (t === 'array') return depth < 6 ? [sample(s.items || {}, depth + 1)] : [];
  if (t === 'integer') return Math.max(s.minimum ?? 1, 1);
  if (t === 'number') return Math.max(s.minimum ?? 1.5, 1);
  if (t === 'boolean') return true;
  const f = s.format;
  if (f === 'email') return `qa+${crypto.randomBytes(3).toString('hex')}@example.com`;
  if (f === 'date-time') return new Date().toISOString(); if (f === 'date') return new Date().toISOString().slice(0, 10);
  if (f === 'uuid') return crypto.randomUUID(); if (f === 'uri' || f === 'url') return 'https://example.com/x';
  const base = 'test-' + crypto.randomBytes(3).toString('hex');
  return s.minLength && base.length < s.minLength ? base.padEnd(s.minLength, 'x') : s.maxLength ? base.slice(0, s.maxLength) : base;
}
const statusOk = (responses, code) => { const keys = Object.keys(responses || {}); if (!keys.length) return true; return keys.includes(String(code)) || keys.includes(`${String(code)[0]}XX`) || keys.includes('default'); };
const jsonSchemaFor = (responses, code) => { const r = deref((responses || {})[String(code)] || (responses || {})[`${String(code)[0]}XX`] || (responses || {}).default); const c = r && r.content; if (!c) return null; const k = Object.keys(c).find((x) => /json/.test(x)); return k && c[k].schema ? c[k].schema : null; };

// ---------- main ----------
const remote = a.base && !/^https?:\/\/(localhost|127\.\d+\.\d+\.\d+|\[::1\])(:\d+)?/i.test(a.base);
const app = await openApp({ root, base: a.base, prod: !a.dev, cmd: a.cmd, logName: 'api-server' });
if (app.verdict) finish(app.verdict);
const findings = []; let calls = 0;
const add = (level, kind, op, msg, extra = {}) => findings.push({ level, kind, op, message: msg, ...extra });
async function call(method, url, { body, rawBody, auth = true } = {}) {
  if (calls >= MAX) return null; calls++;
  const h = { accept: 'application/json', ...(auth ? headers : {}) };
  if (body !== undefined || rawBody !== undefined) h['content-type'] = 'application/json';
  const t = performance.now();
  try {
    const r = await fetch(app.base + url, { method, headers: h, body: rawBody !== undefined ? rawBody : body !== undefined ? JSON.stringify(body) : undefined, redirect: 'manual', signal: AbortSignal.timeout(15_000) });
    const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = undefined; }
    return { status: r.status, ct: r.headers.get('content-type') || '', text, json, ms: Math.round(performance.now() - t) };
  } catch (e) { return { status: 0, error: String(e.cause?.code || e.name), ms: Math.round(performance.now() - t) }; }
}
try {
  const lp = localSpec();
  let specText = null; let specFrom = null;
  if (lp) { if (!fs.existsSync(lp)) finish(verdict(NOT_RUN, 'unavailable', `spec ${relPath(root, lp)} not found`)); specText = fs.readFileSync(lp, 'utf8'); specFrom = relPath(root, lp); }
  else for (const p of [a.spec || ac.spec, '/openapi.json', '/api/openapi.json', '/swagger.json', '/api-docs', '/docs/openapi.json', '/v3/api-docs'].filter(Boolean)) {
    const r = await call('GET', p, { auth: true }); calls--;
    if (r && r.status === 200 && r.json && (r.json.openapi || r.json.swagger)) { specText = r.text; specFrom = `${p} (served by the app)`; break; }
  }
  if (!specText) { app.stop(); finish(verdict(NOT_RUN, 'not_applicable', 'no OpenAPI spec found (add openapi.json or serve /openapi.json; FastAPI serves one by default; Next/Express: zod-to-openapi or a hand-written spec)')); }
  try { SPEC = parseSpecText(specText, specFrom); } catch (e) { app.stop(); finish(verdict(NOT_RUN, 'unavailable', e.message)); }
  if (SPEC.swagger) { app.stop(); finish(verdict(NOT_RUN, 'unavailable', 'Swagger 2.0 spec: convert it to OpenAPI 3 first')); }
  const prefix = (() => { const u = (SPEC.servers || [])[0] && SPEC.servers[0].url; if (!u) return ''; try { return new URL(u, 'http://x').pathname.replace(/\/$/, ''); } catch { return ''; } })();
  say(`api: ${specFrom} · ${Object.keys(SPEC.paths || {}).length} path(s) · ${app.base}${remote ? ' (remote)' : ''}`);
  const mutate = !a['read-only'] && (!remote || a['allow-remote']);
  if (remote && !a['allow-remote']) say('  remote base: read-only (GET contract and auth checks); pass --allow-remote with the owner\'s consent to fuzz mutations');
  for (const [p, item] of Object.entries(SPEC.paths || {})) {
    for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
      const op = item[method]; if (!op) continue;
      const opName = `${method.toUpperCase()} ${p}`;
      if (skip.has(opName)) continue;
      if (method === 'delete' && !a['include-delete']) continue;
      if (method !== 'get' && !mutate) continue;
      const params = [...(item.parameters || []), ...(op.parameters || [])].map(deref);
      let url = prefix + p.replace(/\{([^}]+)\}/g, (_, n) => { const pr = params.find((x) => x.in === 'path' && x.name === n); return encodeURIComponent(String(pr ? (pr.example ?? sample(pr.schema || {})) : 1)); });
      const q = params.filter((x) => x.in === 'query' && x.required).map((x) => `${encodeURIComponent(x.name)}=${encodeURIComponent(String(x.example ?? sample(x.schema || {})))}`);
      if (q.length) url += (url.includes('?') ? '&' : '?') + q.join('&');
      const secured = (op.security || SPEC.security || []).some((s) => Object.keys(s).length);
      const bodySchema = (() => { const rb = deref(op.requestBody); const c = rb && rb.content; if (!c) return null; const k = Object.keys(c).find((x) => /json/.test(x)); return k ? c[k].schema : null; })();
      const valid = bodySchema ? sample(bodySchema) : undefined;
      // auth: anonymous call to a secured operation
      if (secured) {
        const r = await call(method.toUpperCase(), url, { body: valid, auth: false }); if (!r) break;
        if (r.status >= 200 && r.status < 300) add('FAIL', 'auth', opName, `answers ${r.status} without credentials although the spec requires security`);
        else if (r.status >= 500) add('FAIL', 'auth', opName, `answers ${r.status} without credentials (should be 401/403)`);
        if (!hasAuth) continue; // nothing more can be tested without credentials
      }
      // contract: the nominal request
      const r = await call(method.toUpperCase(), url, { body: valid }); if (!r) break;
      if (r.status === 0) add('FAIL', 'contract', opName, `no response (${r.error})`);
      else if (r.status >= 500) add('FAIL', 'contract', opName, `nominal request answered ${r.status}`, { sample: r.text.slice(0, 160) });
      else if (!statusOk(op.responses, r.status)) add('WARN', 'contract', opName, `status ${r.status} is not documented (${Object.keys(op.responses || {}).join(', ')})`);
      else if (r.status < 300) { const sch = jsonSchemaFor(op.responses, r.status); if (sch && r.json !== undefined) { const errs = validate(sch, r.json); if (errs.length) add('FAIL', 'contract', opName, `response does not match its schema: ${errs.slice(0, 3).join('; ')}`); } else if (sch && /json/.test((Object.keys(deref(op.responses[String(r.status)] || {}).content || {})[0]) || '') && r.json === undefined) add('FAIL', 'contract', opName, 'documented JSON response is not JSON'); }
      // fuzz: hostile bodies
      if (bodySchema && method !== 'get') {
        const s = deref(bodySchema); const props = Object.entries(s.properties || {}); const strProp = props.find(([, ps]) => [].concat(deref(ps).type || 'string').includes('string'));
        const cases = [];
        if ((s.required || []).length) cases.push(['missing required fields', {}, true]);
        if (props.length) cases.push(['wrong types', Object.fromEntries(props.map(([k, ps]) => [k, [].concat(deref(ps).type || 'string').includes('string') ? 12345 : 'not-a-' + ([].concat(deref(ps).type)[0] || 'value')])), true]);
        cases.push(['invalid JSON', '{"broken":', true, true]);
        if (strProp) {
          cases.push(['20k-character string', { ...valid, [strProp[0]]: 'x'.repeat(20_000) }, deref(strProp[1]).maxLength != null]);
          cases.push(['injection strings', { ...valid, [strProp[0]]: `' OR 1=1 -- <script>alert(1)</script> ../../etc/passwd \${7*7}` }, false]);
          cases.push(['Arabic, RTL marks and emoji', { ...valid, [strProp[0]]: 'متجر‏ ‮test 🎯 é' }, false]);
        }
        const numProps = props.filter(([, ps]) => [].concat(deref(ps).type || []).some((ty) => ty === 'integer' || ty === 'number')).slice(0, 4);
        for (const [k, ps] of numProps) for (const [lbl, val] of [['zero', 0], ['negative', -1], ['huge', 2 ** 53], ['extreme', -1e308]]) {
          const min = deref(ps).minimum; const max = deref(ps).maximum; const outOfRange = (min != null && val < min) || (max != null && val > max);
          cases.push([`${k} = ${lbl} (${val})`, { ...valid, [k]: val }, outOfRange]);
        }
        for (const [label, body, invalid, raw] of cases) {
          const fr = await call(method.toUpperCase(), url, raw ? { rawBody: body } : { body }); if (!fr) break;
          if (fr.status >= 500 || fr.status === 0) add('FAIL', 'fuzz', opName, `${label}: ${fr.status ? `answered ${fr.status}` : `no response (${fr.error}: the handler hung or crashed)`}: unhandled input`, { sample: (fr.text || '').slice(0, 160) });
          else if (invalid && fr.status >= 200 && fr.status < 300) add('WARN', 'fuzz', opName, `${label}: accepted with ${fr.status} (input validation missing)`);
          if (/text\/html/.test(fr.ct || '') && (fr.text || '').includes('<script>alert(1)</script>')) add('WARN', 'fuzz', opName, `${label}: the <script> payload is echoed raw in HTML (reflected XSS?)`);
        }
      }
    }
  }
} finally { app.stop(); }
const fails = findings.filter((f) => f.level === 'FAIL'); const warns = findings.filter((f) => f.level === 'WARN');
for (const f of findings) say(`${f.level.padEnd(4)} ${f.kind.padEnd(8)} ${f.op}: ${f.message}${f.sample ? `\n       ${f.sample.replace(/\s+/g, ' ')}` : ''}`);
if (calls >= MAX) say(`  stopped at --max ${MAX} requests`);
finish(fails.length ? verdict(FAIL, null, `${fails.length} failure(s), ${warns.length} warning(s) in ${calls} request(s)`) : verdict(PASS, null, `${calls} request(s), ${warns.length} warning(s)`), { calls, findings });
