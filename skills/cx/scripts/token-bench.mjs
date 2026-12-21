#!/usr/bin/env node
// Token-economy benchmark: what the ultron hooks and q.mjs put into Claude's context, compared with raw output and with
// the 6.2 compressor, on real captured tool output (tests/fixtures/tokens). It also checks that nothing Claude acts on
// was lost (failing test names, diagnostic locations). Part 3 is a session MODEL with printed assumptions, not a
// measurement of a live session: use `tokens.mjs` on real transcripts for that.
// Usage: node scripts/token-bench.mjs [--json] [--fixtures dir]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compress } from '../kit/_lib.mjs';
import { squeeze } from '../kit/_squeeze.mjs';
import { outline, symbols, langOf } from '../kit/_outline.mjs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import { route, tierOf, moduleSections, modulePath } from '../kit/_domains.mjs';

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const JSON_OUT = args.includes('--json');
const fx = path.resolve(args.includes('--fixtures') ? args[args.indexOf('--fixtures') + 1] : path.join(SKILL, 'tests', 'fixtures', 'tokens'));
const TOK = 3.6; // characters per token (estimate; exact token counts need the model's tokenizer)
const t = (chars) => Math.round(chars / TOK);
const say = (s = '') => { if (!JSON_OUT) console.log(s); };

// Claude Code's own inline limits (docs: tools-reference, output limits): failures ~10,000 chars head+tail, valid ~30,000.
const NATIVE_FAIL = 10_000; const NATIVE_OK = 30_000;
const CASES = [
  ['vitest-big-fail.txt', 'npm test', true], ['vitest-fail.txt', 'npx vitest run', true], ['jest-fail.txt', 'npx jest', true],
  ['pytest-fail.txt', 'pytest -q', true], ['gotest-v-fail.txt', 'go test -v ./...', true], ['cargo-test-fail.txt', 'cargo test', true],
  ['mocha-fail.txt', 'npx mocha', true], ['playwright-fail.txt', 'npx playwright test', true],
  ['tsc-fail.txt', 'npx tsc --noEmit', true], ['eslint-fail.txt', 'npx eslint .', true], ['rustc-fail.txt', 'cargo build', true],
  ['vitest-big-pass.txt', 'npm test', false], ['next-build.txt', 'npx next build', false], ['vite-build.txt', 'npx vite build', false], ['npm-install.txt', 'npm install', false],
];

// ---- facts Claude needs from each output (names of failing tests, file:line:col of diagnostics)
const strip = (s) => s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
function facts(raw) {
  const r = strip(raw); const names = new Set(); const locs = new Set();
  for (const m of r.matchAll(/^\s*FAIL\s+\S+ > (?:.+ > )?(.+)$/gm)) names.add(m[1].trim());
  for (const m of r.matchAll(/^FAILED \S+::(\S+)/gm)) names.add(m[1]);
  for (const m of r.matchAll(/^\s*--- FAIL: (\S+)/gm)) names.add(m[1]);
  for (const m of r.matchAll(/^---- (\S+) stdout ----$/gm)) names.add(m[1]);
  for (const m of r.matchAll(/^\s*● .+ › (.+)$/gm)) names.add(m[1].trim());
  for (const m of r.matchAll(/^\s{0,4}\d+\) \[\w+\] › \S+ › (.+?)(\s+─+)?$/gm)) names.add(m[1].trim());
  for (const m of r.matchAll(/^(\S+?)\((\d+),(\d+)\): error/gm)) locs.add(`${m[1]}:${m[2]}:${m[3]}`);
  let file = null;
  for (const l of r.split('\n')) { if (/^\S.*\.\w+$/.test(l) && !/\s/.test(l)) file = l.replace(/^\/work\/app\//, ''); const m = l.match(/^\s+(\d+):(\d+)\s+(error|warning)\s/); if (m && file) locs.add(`${file}:${m[1]}:${m[2]}`); }
  for (const m of r.matchAll(/^\s*--> (\S+?):(\d+):(\d+)/gm)) locs.add(`${m[1]}:${m[2]}:${m[3]}`);
  return { names: [...names], locs: [...locs] };
}
function covered(out, f) {
  const o = strip(out).replace(/(\S+?)\((\d+),(\d+)\)/g, '$1:$2:$3');
  // expand grouped locations "file:a:b,c:d" into individual "file:c:d"
  const have = new Set();
  for (const m of o.matchAll(/((?:[\w@.\-]+\/)*[\w@.\-]+\.\w+):((?:\d+:\d+,?)+)/g)) for (const lc of m[2].split(',').filter(Boolean)) have.add(`${m[1].replace(/^\/work\/app\//, '')}:${lc}`);
  const n = f.names.filter((x) => o.includes(x)).length;
  const l = f.locs.filter((x) => have.has(x) || o.includes(x)).length;
  return { names: `${n}/${f.names.length}`, locs: `${l}/${f.locs.length}`, lossless: n === f.names.length && l === f.locs.length };
}
const native = (raw, fail) => { const lim = fail ? NATIVE_FAIL : NATIVE_OK; return raw.length <= lim ? raw.length : fail ? lim : 2_000 + 200; };

// ---- 1. command output
const rows = [];
for (const [file, cmd, fail] of CASES) {
  const p = path.join(fx, file); if (!fs.existsSync(p)) continue;
  const raw = fs.readFileSync(p, 'utf8');
  const old = compress(raw, { maxLines: 25 }).join('\n');
  const sq = squeeze(raw, { cmd, cwd: '/work/app' });
  const f = facts(raw);
  rows.push({ file, cmd, fail, raw: raw.length, native: native(raw, fail), v62: old.length, v63: sq.after, family: sq.family, kept62: covered(old, f), kept63: covered(sq.text, f) });
}
const sum = (k) => rows.reduce((n, r) => n + r[k], 0);
say('1. Command output that enters context (characters; ~3.6 chars per token)');
say('   output                  raw  native*    6.2   6.3  6.3 vs native   facts kept 6.2 -> 6.3 (failing tests | diagnostic locations)');
for (const r of rows) say(`   ${r.file.replace('.txt', '').padEnd(20)} ${String(r.raw).padStart(6)} ${String(r.native).padStart(8)} ${String(r.v62).padStart(6)} ${String(r.v63).padStart(5)} ${(r.native / r.v63).toFixed(1).padStart(10)}x   ${r.kept62.names}|${r.kept62.locs} -> ${r.kept63.names}|${r.kept63.locs}${r.kept63.lossless ? '' : '  (LOSS)'}`);
say(`   total                ${String(sum('raw')).padStart(6)} ${String(sum('native')).padStart(8)} ${String(sum('v62')).padStart(6)} ${String(sum('v63')).padStart(5)} ${(sum('native') / sum('v63')).toFixed(1).padStart(10)}x`);
say('   *native = what Claude Code passes inline without hooks: failed commands up to ~10k chars, successful up to ~30k.');
say('   A failed command run directly cannot be rewritten by a hook (PostToolUseFailure has no output replacement): the 6.3');
say('   column is reached through q.mjs or gate; the hook squeezes successful output and nudges once toward q.mjs.');

// ---- 2. large-file reads
const gen = () => { let s = '// generated store module\n'; for (let i = 0; i < 60; i++) s += `\nexport interface Item${i} { id: string; price: number; qty: number }\n/** total for bucket ${i} */\nexport function total${i}(items: Item${i}[], tax = 0.19): number {\n  let sum = 0;\n  for (const it of items) {\n    if (it.qty < 0) throw new Error('negative qty');\n    sum += it.price * it.qty;\n  }\n  return Math.round(sum * (1 + tax) * 100) / 100;\n}\nexport const label${i} = (it: Item${i}) => \`\${it.id} x\${it.qty}\`;\n`; return s; };
const genPy = () => {
  let s = '"""Generated orders service."""\nfrom dataclasses import dataclass\n';
  for (let i = 0; i < 70; i++) s += `\n\n@dataclass\nclass Order${i}:\n    id: str\n    total: float\n    status: str = "new"\n\n    def pay(self, amount: float) -> None:\n        if amount <= 0:\n            raise ValueError("amount must be positive")\n        self.total -= amount\n        self.status = "paid" if self.total <= 0 else "partial"\n\n\ndef load_${i}(rows):\n    return [Order${i}(r["id"], float(r["total"])) for r in rows]\n`;
  return s;
};
const files = [['generated store.ts', 'store.ts', gen()], ['generated orders.py', 'orders.py', genPy()], ['kit/preflight.mjs', 'preflight.mjs', fs.readFileSync(path.join(SKILL, 'kit', 'preflight.mjs'), 'utf8')]];
const reads = files.map(([label, name, text]) => {
  const n = text.split('\n').length; const whole = text.length + n * 7; // Read adds a line-number prefix per line
  const o = outline(name, text); const range = text.split('\n').slice(0, 120).join('\n').length + 120 * 7;
  return { label, lines: n, whole, outline: o.text.length + 330, range, ratio: whole / (o.text.length + 330 + range) };
});
say('\n2. Reading a large file (characters): whole Read vs outline + one 120-line range read');
for (const r of reads) say(`   ${r.label.padEnd(20)} ${String(r.lines).padStart(5)} lines   whole ${String(r.whole).padStart(6)}   outline ${String(r.outline).padStart(5)} + range ${String(r.range).padStart(5)}   ${r.ratio.toFixed(1)}x smaller`);
say('   Files under 700 lines and 40 KB are read normally; a second identical Read goes through.');

// ---- 3. session model (assumptions printed; not a measurement)
const A = {
  baseTokens: 18_000, skillTokens: 4_400, features: 8, readsPerFeature: [180, 420, 950, 60, 300, 1_400], charsPerLine: 38,
  editsPerFeature: 7, editChars: 1_300, newFileChars: 4_000, assistantTokensPerRequest: 220, extraRequestsPerFeature: 6,
  commandsPerFeature: ['vitest-big-fail.txt', 'tsc-fail.txt', 'eslint-fail.txt', 'vitest-fail.txt', 'vitest-big-pass.txt', 'next-build.txt', 'npm-install.txt'],
  qAdoption: 0.7, summaryDefault: 9_000, summaryStateOnly: 3_500, reinjectAfterCompact: 10_000, statusTokens: 150,
};
const byFile = Object.fromEntries(rows.map((r) => [r.file, r]));
function simulate({ window, economy, clearEvery = 0 }) {
  let ctx = A.baseTokens + A.skillTokens; let total = 0; let requests = 0; let compactions = 0; let peak = ctx;
  const req = (add) => { ctx += add + A.assistantTokensPerRequest; total += ctx; requests++; peak = Math.max(peak, ctx); if (ctx > window) { total += ctx; compactions++; ctx = A.baseTokens + A.skillTokens + (economy ? A.summaryStateOnly : A.summaryDefault) + A.reinjectAfterCompact + A.statusTokens; } };
  for (let f = 0; f < A.features; f++) {
    for (const lines of A.readsPerFeature) {
      const whole = t(lines * (A.charsPerLine + 7));
      if (economy && (lines > 700)) { req(t(2_800)); req(t(130 * (A.charsPerLine + 7))); } else req(whole);
    }
    for (let e = 0; e < A.editsPerFeature; e++) req(t(A.editChars));
    req(t(A.newFileChars));
    for (const c of A.commandsPerFeature) {
      const r = byFile[c]; if (!r) continue;
      const v = !economy ? r.native : r.fail ? A.qAdoption * r.v63 + (1 - A.qAdoption) * r.native : r.v63;
      req(t(v));
    }
    for (let x = 0; x < A.extraRequestsPerFeature; x++) req(0);
    if (clearEvery && (f + 1) % clearEvery === 0 && f + 1 < A.features) { ctx = A.baseTokens + A.statusTokens + A.skillTokens; }
  }
  return { total, requests, compactions, peak, avg: Math.round(total / requests) };
}
const scen = [
  ['no economy, default auto-compact (400k on 1M models)', { window: 367_000, economy: false }],
  ['6.3 economy + 150k cap', { window: 150_000, economy: true }],
  ['6.3 economy + 150k cap + /clear every 2 features', { window: 150_000, economy: true, clearEvery: 2 }],
].map(([name, o]) => ({ name, ...simulate(o) }));
const b = scen[0].total;
say('\n3. Session MODEL (8 features, ~30 requests each; assumptions below; a model, not a measurement)');
for (const s of scen) say(`   ${s.name.padEnd(52)} tokens processed ${(s.total / 1e6).toFixed(2)}M · avg context ${Math.round(s.avg / 1000)}k · peak ${Math.round(s.peak / 1000)}k · compactions ${s.compactions} · ${(b / s.total).toFixed(1)}x`);
say(`   assumptions: base ${A.baseTokens / 1000}k (system prompt, tools, CLAUDE.md) + skill ${A.skillTokens / 1000}k; per feature ${A.readsPerFeature.length} reads of ${A.readsPerFeature.join('/')} lines, ${A.editsPerFeature} edits, 1 new file,`);
say(`   ${A.commandsPerFeature.length} commands from the fixtures, ${A.extraRequestsPerFeature} other requests; ${Math.round(A.qAdoption * 100)}% of failing commands run through q.mjs; compaction summary ${A.summaryDefault / 1000}k default vs ${A.summaryStateOnly / 1000}k state-only.`);
say('   Every request re-sends the whole context (mostly as cheap cache reads), so "tokens processed" is the sum of context sizes.');
say('   Output, thinking and the model\'s own work are the same in all scenarios and are not counted here.');

// ---- 4. 8.0 techniques, measured per event on real code and a real test suite
const med = (xs) => { const v = [...xs].sort((p, q) => p - q); return v.length ? v[Math.floor(v.length / 2)] : 0; };
const SYM = path.join(SKILL, 'kit', 'sym.mjs');
function symSample(files, perFile = 3) {
  const out = [];
  for (const f of files) {
    let text; try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
    if (text.length < 4000) continue;
    const lines = text.split('\n'); const syms = symbols(lines, langOf(f)).filter((x) => x.depth === 0);
    const step = Math.max(1, Math.floor(syms.length / perFile));
    for (let i = 0; i < syms.length && out.filter((o) => o.file === f).length < perFile; i += step) {
      const name = (syms[i].text.match(/(?:function\*?|class|def|const|let|var|type|interface)\s+([\w$]+)/) || [])[1]; if (!name) continue;
      const r = spawnSync(process.execPath, [SYM, 'read', f, name], { encoding: 'utf8' });
      if (r.status !== 0) continue;
      out.push({ file: f, name, whole: text.length + lines.length * 7, part: r.stdout.length });
    }
  }
  return out;
}
const kitFiles = fs.readdirSync(path.join(SKILL, 'kit')).filter((f) => f.endsWith('.mjs')).map((f) => path.join(SKILL, 'kit', f));
const pyRoot = ['/usr/local/lib/python3.13/dist-packages/requests', '/usr/lib/python3/dist-packages/requests'].find((d) => fs.existsSync(d));
const pyFiles = pyRoot ? fs.readdirSync(pyRoot).filter((f) => f.endsWith('.py')).map((f) => path.join(pyRoot, f)) : [];
const symRows = [...symSample(kitFiles), ...symSample(pyFiles)];
const symRatio = med(symRows.map((r) => r.whole / Math.max(1, r.part)));
say('\n4. 8.0 techniques, measured per event (characters that enter context)');
say(`   sym.mjs read vs whole-file Read: ${symRows.length} symbols in ${new Set(symRows.map((r) => r.file)).size} real files (kit JS${pyFiles.length ? ' + requests Python' : ''}): median ${symRatio.toFixed(1)}x smaller (whole median ${med(symRows.map((r) => r.whole))}, symbol median ${med(symRows.map((r) => r.part))})`);
const DEDUP_NOTE = 330;
say(`   read-dedup: a repeated read of an unchanged range costs a ~${DEDUP_NOTE}-char note instead of the range again; on the same files a whole re-read is median ${med(symRows.map((r) => r.whole))} chars (${(med(symRows.map((r) => r.whole)) / DEDUP_NOTE).toFixed(0)}x)`);
// A real node:test suite: 300 passing tests and one failure, through tst.mjs.
let tstRow = null;
const git = spawnSync('git', ['--version']);
if (git.status === 0) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ultron-bench-'));
  const w = (f, c) => { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), c); };
  w('package.json', JSON.stringify({ name: 'b', scripts: { test: 'node --test' } })); w('.gitignore', '.ultron/\n');
  w('m.mjs', 'export const f = (x) => x + 1;\nexport const g = (x) => x * 2 + 1;\n');
  for (let k = 0; k < 6; k++) w(`test/s${k}.test.mjs`, `import test from 'node:test'; import assert from 'node:assert'; import { f, g } from '../m.mjs';\nfor (let i = 0; i < 50; i++) test('s${k} case ' + i, () => assert.equal(f(i), i + 1));\n${k === 0 ? "test('g doubles', () => assert.equal(g(3), 6));\n" : ''}`);
  const benchEnv = { ...process.env }; delete benchEnv.NODE_TEST_CONTEXT;
  const sh = (c, ...a) => spawnSync(c, a, { cwd: d, encoding: 'utf8', env: { ...benchEnv, GIT_AUTHOR_NAME: 'b', GIT_AUTHOR_EMAIL: 'b@b', GIT_COMMITTER_NAME: 'b', GIT_COMMITTER_EMAIL: 'b@b' } });
  sh('git', 'init', '-q'); sh('git', 'add', '-A'); sh('git', 'commit', '-qm', 'i');
  const TST = path.join(SKILL, 'kit', 'tst.mjs');
  const time = (fn) => { const t = Date.now(); const r = fn(); return { ms: Date.now() - t, chars: (r.stdout || '').length + (r.stderr || '').length }; };
  const raw = time(() => sh('npm', 'test', '--silent'));
  const full = time(() => sh(process.execPath, TST, '--fresh'));
  const failed = time(() => sh(process.execPath, TST, '--failed'));
  const cached = time(() => sh(process.execPath, TST, '--failed'));
  tstRow = { raw, full, failed, cached };
  fs.rmSync(d, { recursive: true, force: true });
  say(`   tst.mjs on a real node:test suite (301 tests, 1 failing): raw npm test output ${raw.chars} chars ${raw.ms}ms · tst full ${full.chars} chars ${full.ms}ms · --failed ${failed.chars} chars ${failed.ms}ms · unchanged tree (cache) ${cached.chars} chars ${cached.ms}ms`);
}
say('   How often these events happen is measured per session with tokens.mjs --audit on real transcripts, not modeled here.');

// ---- 5. 9.0 tiered domain reading, measured on the routing benchmark (tests/fixtures/route-tasks.tsv)
const ROUTES = JSON.parse(fs.readFileSync(path.join(SKILL, 'knowledge', 'domains', 'routes.json'), 'utf8'));
const size = (rel) => { try { return fs.statSync(path.join(SKILL, rel)).size; } catch { return 0; } };
const rtasks = fs.readFileSync(path.join(SKILL, 'tests', 'fixtures', 'route-tasks.tsv'), 'utf8').split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split('\t'));
let fullB = 0, tierB = 0, top1 = 0, top3 = 0; const t0 = process.hrtime.bigint();
for (const [task, want] of rtasks) {
  const picked = route({ text: task, routes: ROUTES, max: 3 }).picked; const top = picked[0]?.score || 0;
  if (picked[0]?.id === want) top1++; if (picked.some((p) => p.id === want)) top3++;
  for (const p of picked) {
    const whole = size(modulePath(p.id)) + p.extras.reduce((n, e) => n + size(modulePath(p.id, e)), 0);
    fullB += whole;
    tierB += tierOf(p.score, top) === 'primary' ? whole : moduleSections(path.join(SKILL, modulePath(p.id))).reduce((n, x) => n + x.bytes, 0);
  }
}
const routeMs = Number(process.hrtime.bigint() - t0) / 1e6 / rtasks.length;
const r9 = { tasks: rtasks.length, top1, top3, fullBytes: fullB, tieredBytes: tierB, perTaskFull: Math.round(fullB / rtasks.length), perTaskTiered: Math.round(tierB / rtasks.length), routeMs: +routeMs.toFixed(1) };
say('\n5. 9.0 tiered domain reading on the routing benchmark (characters of knowledge read before work starts)');
say(`   ${r9.tasks} tasks in 4 languages · right domain first ${top1}/${r9.tasks}, in the top 3 ${top3}/${r9.tasks} · routing ${r9.routeMs} ms per task in-process`);
say(`   every picked module whole (8.0) ${r9.perTaskFull} chars/task (~${t(r9.perTaskFull)} tokens) -> tiered ${r9.perTaskTiered} chars/task (~${t(r9.perTaskTiered)} tokens) · ${(fullB / tierB).toFixed(2)}x less`);

if (JSON_OUT) console.log(JSON.stringify({ output: rows, reads, model: { assumptions: A, scenarios: scen }, v8: { sym: { n: symRows.length, medianRatio: symRatio }, tst: tstRow }, v9: r9 }, null, 1));
if (top3 < rtasks.length) { say(`\nFAIL: routing benchmark misses ${rtasks.length - top3} task(s)`); process.exit(1); }
const loss = rows.filter((r) => !r.kept63.lossless);
if (loss.length) { say(`\nFAIL: facts lost in ${loss.map((r) => r.file).join(', ')}`); process.exit(1); }
say('\ntoken-bench: PASS (no failing test name or diagnostic location lost)');
