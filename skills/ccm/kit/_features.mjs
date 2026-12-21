// Feature contract: validation, evidence ledger, freshness and regressions.
// features.json is human-editable; the evidence ledger (.ultron/evidence.json, HMAC-signed with a local key) is
// written only by ultron tools. A feature counts as verified only if its ledger entry matches its current steps,
// so a "passes": true written by any method (Edit, sed, a script, a human) without real verification shows up
// as "unverified". This is integrity checking against shortcuts, not protection against a determined attacker
// with full shell access to this machine.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { readJsonc, gitShort, runSync, atomicWrite, walk, KIT_VERSION } from './_lib.mjs';
import { parseStep } from './_flow.mjs';

export const ID_RE = /^[A-Za-z][\w.-]{0,40}$/;
export const stepsHash = (f) => crypto.createHash('sha256').update(JSON.stringify([f.steps || [], f.before || [], f.after || []])).digest('hex').slice(0, 16);

// ---------- file ----------
export function loadFeatures(root) {
  const file = path.join(root, 'features.json');
  if (!fs.existsSync(file)) return { ok: false, error: 'no features.json', file };
  const raw = fs.readFileSync(file, 'utf8');
  let doc, jsonc = false;
  try { doc = JSON.parse(raw); } catch (e) { doc = readJsonc(file); jsonc = !!doc; if (!doc) return { ok: false, error: `features.json is not valid JSON: ${e.message}`, file }; }
  const list = Array.isArray(doc) ? doc : Array.isArray(doc.features) ? doc.features : null;
  if (!list) return { ok: false, error: 'features.json must be an array or { "features": [...] }', file };
  return { ok: true, file, doc, list, jsonc, raw };
}
export function saveFeatures(L) {
  const out = Array.isArray(L.doc) ? L.list : { ...L.doc, features: L.list };
  atomicWrite(L.file, JSON.stringify(out, null, 2) + '\n');
}

// ---------- validation ----------
export function validate(list) {
  const P = []; const ids = new Map();
  const err = (id, msg) => P.push({ level: 'error', id, msg }); const warn = (id, msg) => P.push({ level: 'warn', id, msg });
  list.forEach((f, i) => {
    const id = f && f.id;
    if (!f || typeof f !== 'object') return err(`#${i}`, 'feature is not an object');
    if (typeof id !== 'string' || !ID_RE.test(id)) err(`#${i}`, `invalid id ${JSON.stringify(id)} (letters, digits, . _ -; starts with a letter)`);
    else if (ids.has(id)) err(id, `duplicate id (also feature #${ids.get(id)})`); else ids.set(id, i);
    if (!(typeof f.title === 'string' && f.title.trim()) && !(typeof f.description === 'string' && f.description.trim())) err(id, 'needs a title or description');
    if (!Array.isArray(f.steps) || !f.steps.length) err(id, 'needs at least one acceptance step');
    else f.steps.forEach((s, k) => {
      if (typeof s !== 'string' || !s.trim()) err(id, `step ${k + 1} is empty or not a string`);
      else if (parseStep(s).kind === 'bad') err(id, `step ${k + 1} cannot be parsed: "${s}"`);
      else if (k && s === f.steps[k - 1] && !/^(wait|click|press|reload|back|forward)\b/i.test(s)) warn(id, `step ${k + 1} repeats step ${k}`);
    });
    for (const key of ['before', 'after']) if (f[key] !== undefined && (!Array.isArray(f[key]) || f[key].some((s) => typeof s !== 'string' || parseStep(s).kind === 'bad'))) err(id, `"${key}" must be an array of valid steps`);
    if (f.priority !== undefined && !(Number.isInteger(f.priority) && f.priority >= 0)) err(id, 'priority must be an integer >= 0');
    if (f.passes !== undefined && typeof f.passes !== 'boolean') err(id, '"passes" must be true or false');
    if (f.passes === undefined) warn(id, '"passes" missing (treated as false)');
    if (f.dependsOn !== undefined && (!Array.isArray(f.dependsOn) || f.dependsOn.some((d) => typeof d !== 'string'))) err(id, '"dependsOn" must be an array of feature ids');
    if (f.paths !== undefined && (!Array.isArray(f.paths) || f.paths.some((p) => typeof p !== 'string'))) err(id, '"paths" must be an array of glob strings');
    if (f.allowErrors !== undefined && (!Array.isArray(f.allowErrors) || f.allowErrors.some((x) => !x || typeof x.pattern !== 'string' || !(typeof x.reason === 'string' && x.reason.trim().length >= 5)))) err(id, '"allowErrors" entries need a "pattern" and a "reason" (why this error is acceptable)');
    else for (const x of f.allowErrors || []) { try { new RegExp(x.pattern, 'i'); } catch (e) { err(id, `allowErrors pattern ${JSON.stringify(x.pattern)} is not a valid regular expression (${e.message})`); } }
    if (f.passes && !f.evidence) warn(id, 'marked passing but has no evidence');
  });
  for (const f of list) for (const d of f.dependsOn || []) { if (d === f.id) err(f.id, 'depends on itself'); else if (!ids.has(d)) err(f.id, `depends on unknown feature ${d}`); }
  // cycles
  const byId = new Map(list.map((f) => [f.id, f])); const state = new Map();
  const visit = (id, trail) => {
    if (state.get(id) === 2) return; if (state.get(id) === 1) { err(id, `circular dependency: ${[...trail, id].join(' -> ')}`); return; }
    state.set(id, 1); for (const d of (byId.get(id) || {}).dependsOn || []) if (byId.has(d)) visit(d, [...trail, id]); state.set(id, 2);
  };
  for (const f of list) if (f && f.id) visit(f.id, []);
  return P;
}

// ---------- ledger ----------
// Local mode (default): .ultron/evidence.json signed with a per-machine key in .ultron/ledger.key (both git-ignored).
// Shared mode: when ULTRON_LEDGER_KEY (>= 32 chars) is in the environment, evidence lives in the committed
// ultron-evidence.json, signed with that key. Every machine and CI job holding the same secret accepts it, so a fresh
// clone or a new cloud sandbox does not have to re-prove everything; anyone without the key (a hand edit, another
// contributor, a merge) breaks the signature and the features show UNVERIFIED. It authenticates evidence; it does
// not stop an agent that can read the secret from its own environment.
const SHARED_KEY = () => { const k = String(process.env.ULTRON_LEDGER_KEY || '').trim(); return k.length >= 32 ? k : null; };
export const ledgerMode = () => (SHARED_KEY() ? 'shared' : 'local');
export const ledgerFile = (root) => (SHARED_KEY() ? path.join(root, 'ultron-evidence.json') : path.join(root, '.ultron', 'evidence.json'));
const keyFile = (root) => path.join(root, '.ultron', 'ledger.key');
function key(root, create = false) {
  const shared = SHARED_KEY(); if (shared) return shared;
  const f = keyFile(root);
  if (fs.existsSync(f)) return fs.readFileSync(f, 'utf8').trim();
  if (!create) return null;
  const k = crypto.randomBytes(32).toString('hex');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  if (!fs.existsSync(path.join(root, '.ultron', '.gitignore'))) fs.writeFileSync(path.join(root, '.ultron', '.gitignore'), '*\n');
  fs.writeFileSync(f, k + '\n', { mode: 0o600 });
  return k;
}
const mac = (k, entries) => crypto.createHmac('sha256', k).update(JSON.stringify(entries)).digest('hex');
const keyId = (k) => crypto.createHash('sha256').update('ultron-ledger:' + k).digest('hex').slice(0, 12);
export function readLedger(root) {
  const f = ledgerFile(root);
  if (!fs.existsSync(f)) return { exists: false, entries: {}, mode: ledgerMode() };
  let j; try { j = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return { exists: true, tampered: 'unreadable', entries: {}, mode: ledgerMode() }; }
  const k = key(root);
  const entries = j.entries || {};
  if (k && j.keyId && j.keyId !== keyId(k)) return { exists: true, tampered: 'signed with a different key (rotate ULTRON_LEDGER_KEY everywhere, or re-verify)', entries, mode: ledgerMode() };
  const got = String(j.mac || ''); const want = k ? mac(k, entries) : '';
  if (!k || got.length !== want.length || !crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want))) return { exists: true, tampered: k ? 'signature mismatch' : 'signing key missing', entries, mode: ledgerMode() };
  return { exists: true, entries, mode: ledgerMode() };
}
export function writeLedger(root, entries) {
  const k = key(root, true);
  atomicWrite(ledgerFile(root), JSON.stringify({ version: 2, kit: KIT_VERSION, mode: ledgerMode(), keyId: keyId(k), entries, mac: mac(k, entries) }, null, 1) + '\n');
}

// ---------- git context ----------
export function gitRef(root) {
  if (!fs.existsSync(path.join(root, '.git'))) return { commit: null, dirty: null };
  const commit = gitShort(root, ['rev-parse', 'HEAD']) || null;
  const dirty = gitShort(root, ['status', '--porcelain']).split('\n').filter((l) => l && !/\.ultron\//.test(l)).length > 0;
  return { commit, dirty };
}
export function changedSince(root, commit) {
  if (!commit || !fs.existsSync(path.join(root, '.git'))) return null;
  const d = runSync('git', ['diff', '--name-only', commit], { cwd: root });
  if (d.status !== 0) return null; // commit not in this history
  const u = runSync('git', ['ls-files', '--others', '--exclude-standard'], { cwd: root });
  return [...new Set([...d.stdout.split('\n'), ...(u.stdout || '').split('\n')].filter(Boolean))];
}
export function globToRe(g) {
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*') { if (g[i + 1] === '*') { re += '.*'; i++; if (g[i + 1] === '/') i++; } else re += '[^/]*'; }
    else if (c === '?') re += '[^/]'; else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp('^' + re + '$');
}

// ---------- status ----------
// todo | verified | stale | regressed | unverified ; with a human "why".
export function featureStatus(root, list, ledger = readLedger(root)) {
  const out = new Map(); const cache = new Map();
  for (const f of list) {
    const e = ledger.entries[f.id];
    if (!f.passes) { out.set(f.id, e && e.regression ? { status: 'regressed', why: `failed at step ${e.regression.failedStep}: ${e.regression.error}`.slice(0, 160), entry: e } : { status: 'todo', entry: e }); continue; }
    if (!ledger.exists) { out.set(f.id, { status: 'unverified', why: (ledger.mode === 'shared' ? 'no shared evidence in ultron-evidence.json yet: run feat.mjs verify ' : 'no local evidence (cloned, or verified before ultron 5): run feat.mjs verify ') + f.id }); continue; }
    if (ledger.tampered) { out.set(f.id, { status: 'unverified', why: `evidence ledger ${ledger.tampered}: re-verify with feat.mjs verify --passed` }); continue; }
    if (!e || !e.verifiedAt) { out.set(f.id, { status: 'unverified', why: 'marked passing without verification by feat.mjs (edited by hand or by a script?)' }); continue; }
    if (e.regression) { out.set(f.id, { status: 'unverified', why: `it was reopened or regressed after its last verification (${String(e.regression.error).slice(0, 60)}): run feat.mjs done ${f.id}` }); continue; }
    if (e.stepsHash !== stepsHash(f)) { out.set(f.id, { status: 'unverified', why: 'acceptance steps changed after it was verified' }); continue; }
    if (Array.isArray(f.paths) && f.paths.length && e.covered && JSON.stringify(e.paths) === JSON.stringify(f.paths)) {
      const now = coveredFiles(root, f) || {};
      const hit = [...new Set([...Object.keys(now), ...Object.keys(e.covered)])].filter((k) => now[k] !== e.covered[k]).sort();
      if (hit.length) { out.set(f.id, { status: 'stale', why: `covered files changed since verification: ${hit.slice(0, 4).join(', ')}${hit.length > 4 ? ' +' + (hit.length - 4) : ''}`, entry: e }); continue; }
    } else if (Array.isArray(f.paths) && f.paths.length && e.git && e.git.commit) {
      if (!cache.has(e.git.commit)) cache.set(e.git.commit, changedSince(root, e.git.commit));
      const ch = cache.get(e.git.commit);
      if (ch) { const res = f.paths.map(globToRe); const hit = ch.filter((c) => res.some((r) => r.test(c))); if (hit.length) { out.set(f.id, { status: 'stale', why: `covered files changed since verification: ${hit.slice(0, 4).join(', ')}${hit.length > 4 ? ' +' + (hit.length - 4) : ''}`, entry: e }); continue; } }
    }
    out.set(f.id, { status: 'verified', why: e.legacy ? 'legacy v4 evidence (re-verify to get full evidence)' : '', entry: e });
  }
  return out;
}

// Record a successful verification.
// Content fingerprint of the files a feature covers (its "paths" globs): staleness without depending on commits.
export function coveredFiles(root, f) {
  if (!Array.isArray(f.paths) || !f.paths.length) return null;
  const res = f.paths.map(globToRe); const out = {}; let n = 0;
  walk(root, (p, rel) => { if (n >= 400 || !res.some((r) => r.test(rel))) return; try { out[rel] = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex').slice(0, 16); n++; } catch {} });
  return out;
}
export function recordVerified(root, L, f, ev) {
  const ledger = readLedger(root);
  const entries = ledger.tampered ? {} : { ...ledger.entries };
  const prev = entries[f.id];
  const entry = { id: f.id, verifiedAt: new Date().toISOString(), kit: KIT_VERSION, stepsHash: stepsHash(f), paths: f.paths || null, covered: coveredFiles(root, f), ...ev, history: [...((prev && prev.history) || []), ...(prev ? [{ ...prev, history: undefined }] : [])].slice(-5) };
  entries[f.id] = entry; writeLedger(root, entries);
  f.passes = true;
  f.evidence = { verifiedAt: entry.verifiedAt.slice(0, 16) + 'Z', gate: ev.gate.state + (ev.gate.reason ? `(${ev.gate.reason})` : ''), acceptance: `${ev.acceptance.state} ${ev.acceptance.steps} steps`, commit: ev.git.commit ? ev.git.commit.slice(0, 8) : null, dirty: ev.git.dirty, by: `ultron ${KIT_VERSION}` };
  saveFeatures(L);
  return entry;
}
// Record a regression: keep prior evidence, mark for revalidation, say where to look.
export function recordRegression(root, L, f, { failedStep, error, command }) {
  const ledger = readLedger(root);
  const entries = ledger.tampered ? {} : { ...ledger.entries };
  const prev = entries[f.id] || { id: f.id };
  const since = prev.git && prev.git.commit ? changedSince(root, prev.git.commit) : null;
  const routes = (f.steps || []).map((s) => (s.match(/^goto\s+(\S+)/i) || s.match(/^(?:GET|POST|PUT|PATCH|DELETE)\s+(\S+)/i) || [])[1]).filter(Boolean);
  const likely = since ? since.filter((c) => /\.(m?[jt]sx?|py|vue|svelte|css|prisma|sql)$/.test(c)).slice(0, 6) : [];
  entries[f.id] = { ...prev, regression: { at: new Date().toISOString(), failedStep, error: String(error).slice(0, 300), command, changedSinceVerified: likely, routes } };
  writeLedger(root, entries);
  f.passes = false;
  f.evidence = { ...(typeof f.evidence === 'object' && f.evidence ? f.evidence : {}), regression: `failed step ${failedStep} on ${new Date().toISOString().slice(0, 16)}Z` };
  saveFeatures(L);
  return { routes, likely };
}
// v4 -> v5: passing features with v4 evidence strings get a legacy ledger entry (clearly labeled, never "full").
export function migrateLegacy(root, L) {
  const ledger = readLedger(root);
  if (ledger.tampered) return 0;
  const entries = { ...ledger.entries }; let n = 0;
  for (const f of L.list) if (f.passes && !entries[f.id] && typeof f.evidence === 'string' && /gate ok|steps ok/.test(f.evidence)) {
    entries[f.id] = { id: f.id, verifiedAt: new Date().toISOString(), legacy: true, legacyEvidence: f.evidence, stepsHash: stepsHash(f), kit: 'v4', git: gitRef(root), gate: { state: 'PASS', reason: 'legacy', note: 'claimed by v4 evidence; not re-run by v5' }, acceptance: { state: 'PASS', steps: (f.steps || []).length, note: 'claimed by v4 evidence' } };
    n++;
  }
  if (n) writeLedger(root, entries);
  return n;
}
