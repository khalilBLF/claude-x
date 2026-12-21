// Domain probes: each domain's failure catalog as small, precise detectors (knowledge/domains/<id>/probes.json).
// A probe is a lead for review, never a verdict on its own: it names the file and line, what usually goes wrong
// there and the fix. Precision beats recall: every probe ships a bad and a good example that the self-test checks.
import fs from 'node:fs';
import path from 'node:path';

export const SEVERITIES = ['high', 'medium', 'low'];
const TEST_PATH = /(^|\/)(test|tests|__tests__|spec|specs|e2e|fixtures?|testdata|mocks?)\/|\.(test|spec|stories)\.|_test\.(go|py)$|(^|\/)test_[^/]+\.py$|(^|\/)conftest\.py$/i;
const NESTED_QUANT = /\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)[+*{]/;

const rx = (src, flags = '') => new RegExp(src, flags);

/** Problems in one probes.json object. Returns [] when it is valid. */
export function checkProbeFile(obj, domain, { stress = null, budgetMs = 300 } = {}) {
  const errs = [];
  if (!obj || typeof obj !== 'object' || !Array.isArray(obj.probes)) return ['probes.json must be {"domain": ..., "probes": [...]}'];
  if (domain && obj.domain !== domain) errs.push(`domain field "${obj.domain}" != folder "${domain}"`);
  const seen = new Set();
  for (const [i, p] of obj.probes.entries()) {
    const at = `probe ${p && p.id ? p.id : '#' + i}`;
    if (!p || typeof p !== 'object') { errs.push(`${at}: not an object`); continue; }
    if (!/^[a-z0-9][a-z0-9-]{2,48}$/.test(p.id || '')) errs.push(`${at}: id must be kebab-case, 3-49 chars`);
    if (seen.has(p.id)) errs.push(`${at}: duplicate id`); seen.add(p.id);
    if (!SEVERITIES.includes(p.severity)) errs.push(`${at}: severity must be high, medium or low`);
    if (p.flags && !/^[is]*$/.test(p.flags)) errs.push(`${at}: flags may hold only i and s`);
    for (const k of ['files', 'match', 'when', 'unless']) {
      if (p[k] === undefined) { if (k === 'files' || k === 'match') errs.push(`${at}: ${k} missing`); continue; }
      if (typeof p[k] !== 'string' || !p[k]) { errs.push(`${at}: ${k} must be a non-empty regex string`); continue; }
      try { rx(p[k]); } catch (e) { errs.push(`${at}: ${k} is not a valid regex (${e.message})`); }
      if (NESTED_QUANT.test(p[k])) errs.push(`${at}: ${k} has a nested quantifier like (a+)+ (catastrophic backtracking risk)`);
      if (/\[\\s\\S\]\*|\.\*\?\?|\[\\s\\S\]\+/.test(p[k])) errs.push(`${at}: ${k} uses an unbounded [\\s\\S]* / [\\s\\S]+; bound it, e.g. [\\s\\S]{0,400}`);
    }
    for (const [k, max] of [['message', 160], ['fix', 200]]) {
      if (typeof p[k] !== 'string' || p[k].length < 10) errs.push(`${at}: ${k} missing or too short`);
      else if (p[k].length > max) errs.push(`${at}: ${k} longer than ${max} chars`);
    }
    const ex = p.examples;
    if (!ex || typeof ex.path !== 'string' || typeof ex.bad !== 'string' || typeof ex.good !== 'string') { errs.push(`${at}: examples {path, bad, good} missing`); continue; }
    try {
      if (!rx(p.files, 'i').test(ex.path)) errs.push(`${at}: examples.path "${ex.path}" does not match files`);
      if (!probeHits(p, ex.path, ex.bad).length) errs.push(`${at}: does not fire on examples.bad`);
      if (probeHits(p, ex.path, ex.good).length) errs.push(`${at}: fires on examples.good (false positive)`);
    } catch (e) { errs.push(`${at}: ${e.message}`); }
    // Speed: a probe runs on every file of a repository, so a regex that backtracks badly on ordinary code is a defect.
    if (stress) {
      const t0 = performance.now();
      try { probeHits({ ...p, when: undefined, unless: undefined, tests: true }, ex.path, stress); } catch {}
      const ms = performance.now() - t0;
      if (ms > budgetMs) errs.push(`${at}: too slow (${Math.round(ms)} ms on the stress text, budget ${budgetMs} ms): remove ambiguous repetition such as ([ \\t]{1,9}[^\\n]*\\n){0,9}`);
    }
  }
  return errs;
}

/** Line numbers (1-based) where probe p fires on text of file rel. Max 5 per file. */
export function probeHits(p, rel, text) {
  if (!rx(p.files, 'i').test(rel)) return [];
  if (!p.tests && TEST_PATH.test(rel)) return [];
  const fl = 'm' + (p.flags || '');
  if (p.when && !rx(p.when, fl).test(rel + '\n' + text)) return [];  // when may match the path or the content
  if (p.unless && rx(p.unless, fl).test(text)) return [];
  const re = rx(p.match, 'g' + fl);
  const lines = []; let m; let guard = 0;
  while ((m = re.exec(text)) && guard++ < 200) {
    const line = text.slice(0, m.index).split('\n').length;
    if (!lines.includes(line)) lines.push(line);
    if (lines.length >= 5) break;
    if (m[0] === '') re.lastIndex++;
  }
  return lines;
}

export function loadProbes(skill, ids) {
  const out = [];
  const dom = path.join(skill, 'knowledge', 'domains');
  for (const id of ids) {
    const f = path.join(dom, id, 'probes.json');
    if (!fs.existsSync(f)) continue;
    try { const o = JSON.parse(fs.readFileSync(f, 'utf8')); for (const p of o.probes || []) out.push({ ...p, domain: id }); } catch { /* reported by validate-skill */ }
  }
  return out;
}

/** A stress text for the speed check: each probe's example lines followed by a long indented body that never
 * completes a match (the shape that makes ambiguous repetition backtrack), plus all examples. About 0.5 MB. */
export function stressText(allProbes) {
  const ex = allProbes.flatMap((p) => (p.examples ? [p.examples.bad, p.examples.good] : []));
  const words = ['value = obj.get(key)', 'if x:', 'return f(x, y)', 'const a = b + c;', '', 'x += 1  # note', '}'];
  const body = []; for (let i = 0; i < 24; i++) body.push(`${' '.repeat(1 + (i % 12))}${i % 3 ? '' : '\t'}${words[i % words.length]}`);
  const heads = [...new Set(allProbes.flatMap((p) => (p.examples ? p.examples.bad.split('\n').slice(0, 1) : [])))];
  return [...ex, ...heads.map((h) => `${h}\n${body.join('\n')}`)].join('\n');
}

// ---------- guarded execution: a probe whose regex backtracks badly is stopped, never hangs the run ----------
// JavaScript regexes cannot be interrupted, so probes run in a worker thread; the main thread kills it when a probe
// or a file takes longer than the budget, records the culprit and carries on without it.
const WORKER = `
import { parentPort, workerData } from 'node:worker_threads';
import fs from 'node:fs';
import { probeHits } from ${JSON.stringify(new URL('./_probes.mjs', import.meta.url).href)};
const { mode, probes, files, stress, skip } = workerData;
const bad = new Set(skip);
if (mode === 'speed') {
  for (let i = 0; i < probes.length; i++) {
    const p = probes[i]; if (bad.has(i)) continue;
    parentPort.postMessage({ at: i });
    const t0 = performance.now();
    try { probeHits({ ...p, when: undefined, unless: undefined, tests: true }, p.examples ? p.examples.path : 'x', stress); } catch {}
    parentPort.postMessage({ done: i, ms: performance.now() - t0 });
  }
} else {
  const end = workerData.fine ? Math.min(files.length, workerData.start + 1) : files.length;
  for (let f = workerData.start; f < end; f++) {
    const { abs, rel } = files[f];
    let text; try { text = fs.readFileSync(abs, 'utf8'); } catch { continue; }
    parentPort.postMessage({ at: -1, f });
    for (let i = 0; i < probes.length; i++) {
      if (bad.has(i)) continue;
      if (workerData.fine) parentPort.postMessage({ at: i, f });
      let lines = []; try { lines = probeHits(probes[i], rel, text); } catch {}
      if (lines.length) parentPort.postMessage({ hit: i, f, lines });
    }
  }
}
parentPort.postMessage({ end: true });
`;
export async function guarded({ mode, probes, files = [], stress = '', budgetMs = 3000 }) {
  const { Worker } = await import('node:worker_threads');
  const url = new URL('data:text/javascript,' + encodeURIComponent(WORKER));
  const skip = new Set(); const slow = []; const hits = []; const times = new Map(); let start = 0; let fine = false;
  for (;;) {
    const res = await new Promise((resolve) => {
      const w = new Worker(url, { workerData: { mode, probes, files, stress, skip: [...skip], start, fine } });
      let last = null; let timer;
      const arm = () => { clearTimeout(timer); timer = setTimeout(() => { w.terminate(); resolve({ killed: last }); }, budgetMs); };
      arm();
      w.on('message', (m) => {
        if (m.at !== undefined) { last = m; if (m.f !== undefined && m.f !== start) start = m.f; arm(); }
        if (m.done !== undefined) times.set(m.done, m.ms);
        if (m.hit !== undefined) hits.push(m);
        if (m.end) { clearTimeout(timer); w.terminate(); resolve({ end: true }); }
      });
      w.on('error', (e) => { clearTimeout(timer); resolve({ error: e.message }); });
    });
    if (res.end) { if (fine) { fine = false; start += 1; if (start < files.length) continue; } return { hits, slow, times }; }
    if (res.error || !res.killed) return { hits, slow, times, error: res.error };
    if (mode === 'scan' && res.killed.at === -1) { fine = true; for (let k = hits.length - 1; k >= 0; k--) if (hits[k].f === res.killed.f) hits.splice(k, 1); continue; }
    skip.add(res.killed.at); slow.push({ probe: probes[res.killed.at], file: res.killed.f !== undefined ? files[res.killed.f].rel : null });
    // the file that was being scanned is restarted without the slow probe (hits already reported stay)
    for (let k = hits.length - 1; k >= 0; k--) if (hits[k].f === res.killed.f) hits.splice(k, 1);
  }
}
