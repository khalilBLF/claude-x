// Regression tests for the 6.3 token economy: family-aware squeezing (lossless on the facts Claude acts on), large-file
// read outlines, the PostToolUse/PostToolUseFailure/PreCompact/Stop hook paths in plugin and opted-in projects,
// the auto-compact cap written by init, q.mjs summaries, tokens --savings and the benchmark itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { squeeze, detectFamily } from '../kit/_squeeze.mjs';
import { outline } from '../kit/_outline.mjs';
import { contextTokens, compactWindow } from '../kit/_ctx.mjs';

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KIT = path.join(SKILL, 'kit');
const FX = path.join(SKILL, 'tests', 'fixtures', 'tokens');
const fx = (f) => fs.readFileSync(path.join(FX, f), 'utf8');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), `ultron63-${p}-`));
const write = (dir, files) => { for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), c); } return dir; };
const hook = (mode, input, { plugin = true, env = {} } = {}) => spawnSync(process.execPath, [path.join(KIT, 'hook.mjs'), mode, ...(plugin ? ['--plugin'] : [])], { input: JSON.stringify(input), encoding: 'utf8', timeout: 60_000, env: { ...process.env, CLAUDE_PROJECT_DIR: '', ...env } });
const out = (r) => (r.stdout.trim() ? JSON.parse(r.stdout) : null);
const bigTs = () => { let s = ''; for (let i = 0; i < 80; i++) s += `\nexport function total${i}(items: number[]): number {\n  let sum = 0;\n  for (const x of items) {\n    sum += x * ${i};\n  }\n  return sum;\n}\n`; return s; };

test('squeeze: every failing test and every diagnostic location survives, and the output shrinks', () => {
  const cases = [
    ['vitest-big-fail.txt', 'npm test', ['10-10', '14-12', '2-7', '20-1', '25-2', '30-0', '34-2', '6-5'], 6],
    ['pytest-fail.txt', 'pytest -q', ['test_total_4', 'test_total_11', 'test_total_23', 'test_ratio_zero', 'ZeroDivisionError'], 3],
    ['gotest-v-fail.txt', 'go test -v ./...', ['TestTotal3', 'TestTotal17', 'want 99'], 5],
    ['cargo-test-fail.txt', 'cargo test', ['tests::fails_eq', 'tests::panics', 'right: 5', 'boom'], 5],
    ['jest-fail.txt', 'npx jest', ['computes total', 'rejects negative', 'Expected: 30', 'src/cart.test.js:12:21'], 2],
    ['playwright-fail.txt', 'npx playwright test', ['home has title', 'tests/a.spec.ts:4:22'], 2],
    ['mocha-fail.txt', 'npx mocha', ['computes total', '20 == 30', 'test/cart.test.js:9:12'], 1.5],
  ];
  for (const [f, cmd, must, minRatio] of cases) {
    const raw = fx(f); const r = squeeze(raw, { cmd, cwd: '/work/app' });
    assert.equal(r.family, 'tests', f);
    for (const m of must) assert.ok(r.text.includes(m), `${f}: lost "${m}"\n${r.text}`);
    assert.ok(raw.length / r.after >= minRatio, `${f}: ${raw.length} -> ${r.after}`);
  }
  // diagnostics: 28 tsc errors and 57 eslint problems keep every file:line:col
  const tsc = squeeze(fx('tsc-fail.txt'), { cmd: 'npx tsc --noEmit' });
  assert.equal(tsc.family, 'diag');
  for (const l of [5, 11, 17, 23, 29, 35, 41, 47, 53, 59, 65, 71, 77, 83]) assert.match(tsc.text, new RegExp(`[:,]${l}:21[,\\s]|[:,]${l}:21$`, 'm'), `tsc line ${l}`);
  assert.match(tsc.text, /TS2345 ×14/); assert.match(tsc.text, /TS2322 ×14/);
  const esl = squeeze(fx('eslint-fail.txt'), { cmd: 'npx eslint .', cwd: '/work/app' });
  assert.equal(esl.family, 'lint');
  assert.match(esl.text, /no-console ×14/); assert.match(esl.text, /57 problems/); assert.match(esl.text, /vite\.config\.ts:2:86/);
  const rs = squeeze(fx('rustc-fail.txt'), { cmd: 'cargo build' });
  assert.match(rs.text, /E0308 ×1: mismatched types\n\s+at src\/main\.rs:4:18/); assert.match(rs.text, /E0425/); assert.match(rs.text, /unused variable/);
  // a passing run keeps its counts
  const pass = squeeze(fx('vitest-big-pass.txt'), { cmd: 'npm test' });
  assert.match(pass.text, /Tests\s+600 passed/); assert.ok(pass.after < 200, pass.text);
});

test('squeeze: robust on empty, binary-ish, huge and unknown input; budget is respected', () => {
  assert.equal(squeeze('').text, '');
  assert.ok(squeeze('\u0000\u0001\u0002garbage\n'.repeat(50)).after < 4000);
  const huge = Array.from({ length: 200_000 }, (_, i) => `line ${i} ok`).join('\n') + '\nError: boom at src/a.ts:3:4\n';
  const h = squeeze(huge, { cmd: 'node build.js', budget: 1500 });
  assert.ok(h.after <= 1600, String(h.after)); assert.match(h.text, /boom/);
  assert.equal(detectFamily('npm install', []), 'install');
  assert.equal(detectFamily('ls -la', ['a', 'b']), 'generic');
  // generic regroups lines that differ only by location instead of hiding them
  const g = squeeze(Array.from({ length: 30 }, (_, i) => `warning: deprecated call at src/m${i}.js:${i + 1}:2`).join('\n') + '\nfatal error: stop\n', { cmd: 'make' });
  assert.match(g.text, /×30; also at src\/m1\.js:2:2/);
});

test('outline: symbols with correct line numbers for TS, Python and Markdown; sampled lines when nothing is recognized', () => {
  const ts = bigTs(); const o = outline('a.ts', ts); const lines = ts.split('\n');
  const m = o.text.match(/^\s*(\d+): export function total7\b/m); assert.ok(m, o.text.slice(0, 300));
  assert.match(lines[Number(m[1]) - 1], /export function total7\(/);
  const py = 'import x\n\nclass A:\n    def run(self):\n        pass\n\nasync def main():\n    pass\n';
  const op = outline('m.py', py); assert.match(op.text, /^3: class A/m); assert.match(op.text, /^4:\s+def run/m); assert.match(op.text, /^7: async def main/m);
  const md = '# T\n\ntext\n\n## Two\n```\n# not a heading\n```\n### Three\n';
  const om = outline('r.md', md); assert.match(om.text, /1: # T/); assert.match(om.text, /5:\s+## Two/); assert.ok(!/not a heading/.test(om.text));
  const plain = outline('x.dat', 'a\n'.repeat(500)); assert.match(plain.text, /sampled lines/);
  const capped = outline('a.ts', Array.from({ length: 3000 }, (_, i) => `export const v${i} = (x) => x;`).join('\n'));
  assert.ok(capped.text.length <= 3300, String(capped.text.length));
});

test('read guard: a large whole-file Read gets an outline once; ranges, small files, binaries and a repeat go through; nothing written into a plugin-only project', () => {
  const d = write(tmp('read'), { 'big.ts': bigTs().repeat(2), 'small.ts': 'export const a = 1;\n', 'img.png': 'x'.repeat(60_000) });
  const data = tmp('pdata'); const env = { CLAUDE_PLUGIN_DATA: data };
  const read = (file, extra = {}, sid = 's1') => hook('pre-file', { session_id: sid, cwd: d, tool_name: 'Read', tool_input: { file_path: path.join(d, file), ...extra } }, { env });
  const first = out(read('big.ts'));
  assert.equal(first.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(first.hookSpecificOutput.permissionDecisionReason, /big\.ts is large \(\d+ lines/);
  assert.match(first.hookSpecificOutput.permissionDecisionReason, /export function total3/);
  assert.equal(read('big.ts').stdout, '', 'the same Read again goes through');
  assert.equal(out(read('big.ts', {}, 's2')).hookSpecificOutput.permissionDecision, 'deny', 'a new session is guarded again');
  assert.equal(read('big.ts', { offset: 100, limit: 80 }, 's3').stdout, '');
  assert.equal(read('big.ts', { allow_large: true }, 's4').stdout, '');
  assert.equal(read('small.ts', {}, 's5').stdout, '');
  assert.equal(read('img.png', {}, 's6').stdout, '');
  assert.deepEqual(fs.readdirSync(d).sort(), ['big.ts', 'img.png', 'small.ts'], 'plugin-only project stays untouched');
  // config switch
  write(d, { '.claude/ultron/config.json': JSON.stringify({ readOutline: false }) });
  assert.equal(read('big.ts', {}, 's7').stdout, '');
});

test('post-bash: big output is squeezed in a plugin-only project with the log kept outside it; kit output, persisted previews and small output untouched; secrets still redacted', () => {
  const d = tmp('pb'); const data = tmp('pdata'); const env = { CLAUDE_PLUGIN_DATA: data };
  const pb = (cmd, stdout) => hook('post-bash', { session_id: 'x', cwd: d, tool_name: 'Bash', tool_input: { command: cmd }, tool_response: { stdout, stderr: '', interrupted: false, isImage: false } }, { env });
  const r = out(pb('npm test', fx('vitest-big-fail.txt')));
  const text = r.hookSpecificOutput.updatedToolOutput.stdout;
  assert.match(text, /^\[ultron\] output \d+ chars -> \d+; full log/);
  assert.match(text, /suite 34-2/);
  const logPath = text.match(/full log \(secrets redacted\): (\S+)/)[1];
  assert.ok(logPath.startsWith(data) && fs.existsSync(logPath), logPath);
  assert.deepEqual(fs.readdirSync(d), []);
  assert.equal(pb(`node "${path.join(KIT, 'gate.mjs')}"`, 'x\n'.repeat(5000)).stdout, '');
  assert.equal(pb('npm test', 'Output too large (40KB). Full output saved to: /tmp/tool-results/abc.txt\n' + 'x'.repeat(3000)).stdout, '');
  assert.equal(pb('npm test', 'ok\n').stdout, '');
  const sec = out(pb('env', 'OPENAI_API_KEY=sk-proj-' + 'a'.repeat(48) + '\n'));
  assert.match(sec.hookSpecificOutput.updatedToolOutput.stdout, /redacted/);
  assert.ok(!sec.hookSpecificOutput.updatedToolOutput.stdout.includes('a'.repeat(48)));
});

test('post-fail: one note per kind of failure per session; silent for small output, kit tools and q.mjs', () => {
  const d = tmp('pf'); const env = { CLAUDE_PLUGIN_DATA: tmp('pdata') };
  const pf = (cmd, error, sid = 'a') => hook('post-fail', { session_id: sid, cwd: d, tool_name: 'Bash', tool_input: { command: cmd }, error, is_interrupt: false }, { env });
  const big = 'Exit code 1\n' + fx('vitest-big-fail.txt').slice(0, 9800);
  const n = out(pf('npm test', big));
  assert.match(n.hookSpecificOutput.additionalContext, /failed tests output .*q\.mjs/);
  assert.equal(pf('npm test', big).stdout, '', 'told once');
  assert.ok(out(pf('npx tsc --noEmit', 'Exit code 2\n' + fx('tsc-fail.txt').repeat(2))), 'another kind is told once too');
  assert.equal(pf('npm test', 'Exit code 1\nshort', 'b').stdout, '');
  assert.equal(pf(`node "${path.join(KIT, 'q.mjs')}" npm test`, big, 'c').stdout, '');
});

test('pre-compact: state-only instructions everywhere; opted-in projects also point to status', () => {
  const plain = hook('pre-compact', { session_id: 'z', cwd: tmp('pc'), trigger: 'auto' }, { env: { CLAUDE_PLUGIN_DATA: tmp('pdata') } });
  assert.equal(plain.status, 0); assert.match(plain.stdout, /state-only/); assert.match(plain.stdout, /Leave out: file contents/); assert.ok(!/ultron status/.test(plain.stdout));
  const opted = write(tmp('pc2'), { 'features.json': '{"features":[]}' });
  assert.match(hook('pre-compact', { session_id: 'z', cwd: opted, trigger: 'manual' }).stdout, /ultron status is printed automatically/);
});

test('stop: context notice to the user above the threshold, once per band, in Arabic when the reply was Arabic; never below it', () => {
  const d = tmp('st'); const env = { CLAUDE_PLUGIN_DATA: tmp('pdata') };
  const tr = (n) => { const f = path.join(tmp('tr'), 't.jsonl'); fs.writeFileSync(f, [JSON.stringify({ type: 'user', message: { content: 'x' } }), JSON.stringify({ type: 'assistant', message: { usage: { input_tokens: 10, cache_read_input_tokens: n, cache_creation_input_tokens: 0 } } }), JSON.stringify({ type: 'assistant', isSidechain: true, message: { usage: { input_tokens: 1, cache_read_input_tokens: 999_999 } } })].join('\n') + '\n'); return f; };
  const stop = (n, msg, sid) => hook('stop', { session_id: sid, cwd: d, transcript_path: tr(n), last_assistant_message: msg, stop_hook_active: false }, { env });
  assert.equal(stop(90_000, 'Done.', 'q1').stdout, '');
  const en = out(stop(130_000, 'Done.', 'q2')); assert.match(en.systemMessage, /Context is ~130k tokens/);
  assert.equal(stop(150_000, 'Done.', 'q2').stdout, '', 'same band: silent');
  assert.match(out(stop(185_000, 'Done.', 'q2')).systemMessage, /~185k/, 'next band: told again');
  assert.match(out(stop(140_000, 'تم التنفيذ.', 'q3')).systemMessage, /السياق الآن/);
  assert.equal(contextTokens(tr(123_456)).tokens, 123_466);
  assert.equal(contextTokens('/nonexistent/x.jsonl'), null);
});

test('init: writes autoCompactWindow 150000 once, keeps a value the project set, honors and remembers --no-compact-cap, uninstall removes only its own', () => {
  // The session's own CLAUDE_CODE_AUTO_COMPACT_WINDOW (cloud environments set it) overrides settings by design: isolate it.
  const saved = process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW; delete process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW;
  try {
  const init = (d, ...f) => spawnSync(process.execPath, [path.join(SKILL, 'scripts', 'init.mjs'), d, ...f], { encoding: 'utf8', timeout: 120_000 });
  const settings = (d) => JSON.parse(fs.readFileSync(path.join(d, '.claude', 'settings.json'), 'utf8'));
  const a = write(tmp('i1'), { 'package.json': '{"name":"a"}' });
  assert.equal(init(a).status, 0);
  const s = settings(a); assert.equal(s.autoCompactWindow, 150000);
  assert.ok(s.hooks.PreCompact && s.hooks.PostToolUseFailure && s.hooks.PreToolUse.some((g) => /Read/.test(g.matcher)));
  assert.equal(compactWindow(a), 150000);
  assert.equal(init(a, '--uninstall').status, 0);
  assert.equal(settings(a).autoCompactWindow, undefined);
  const b = write(tmp('i2'), { 'package.json': '{"name":"b"}', '.claude/settings.json': JSON.stringify({ autoCompactWindow: 300000 }) });
  assert.equal(init(b).status, 0); assert.equal(settings(b).autoCompactWindow, 300000);
  assert.equal(init(b, '--uninstall').status, 0); assert.equal(settings(b).autoCompactWindow, 300000, 'the user\'s value survives uninstall');
  const c = write(tmp('i3'), { 'package.json': '{"name":"c"}' });
  assert.equal(init(c, '--no-compact-cap').status, 0); assert.equal(settings(c).autoCompactWindow, undefined);
  assert.equal(init(c, '--update').status, 0); assert.equal(settings(c).autoCompactWindow, undefined, 'opt-out remembered');
  } finally { if (saved !== undefined) process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = saved; }
});

test('q.mjs: a failing test run prints grouped failures with locations; a passing run reports its counts', () => {
  const d = write(tmp('q'), {
    'fail.mjs': `process.stdout.write(${JSON.stringify(fx('pytest-fail.txt'))}); process.exit(1);`,
    'pass.mjs': `process.stdout.write(${JSON.stringify(fx('vitest-big-pass.txt'))});`,
  });
  const f = spawnSync(process.execPath, [path.join(KIT, 'q.mjs'), '--name', 'pytest', '--', 'node', 'fail.mjs'], { cwd: d, encoding: 'utf8' });
  assert.equal(f.status, 1); assert.match(f.stdout, /FAIL pytest exit 1/); assert.match(f.stdout, /test_ratio_zero/); assert.match(f.stdout, /raised at calc\.py:5/);
  const p = spawnSync(process.execPath, [path.join(KIT, 'q.mjs'), '--name', 'vitest', '--', 'node', 'pass.mjs'], { cwd: d, encoding: 'utf8' });
  assert.equal(p.status, 0); assert.match(p.stdout, /^OK vitest .*tests: Test Files\s+40 passed/m);
});

test('tokens --savings sums what the hooks kept out of context for the latest session', () => {
  const d = write(tmp('sv'), { '.ultron/logs/hooks.jsonl': [
    { t: '2026-12-03T10:00:00Z', sid: 'old', decision: 'rewrite', rule: 'compress', before: 99999, after: 1 },
    { t: '2026-12-03T11:00:00Z', sid: 'new', decision: 'rewrite', rule: 'compress', before: 10000, after: 1000 },
    { t: '2026-12-03T11:01:00Z', sid: 'new', decision: 'deny', rule: 'read-outline', before: 40000, after: 3000 },
    { t: '2026-12-03T11:02:00Z', sid: 'new', decision: 'warn', rule: 'fail-output', missed: 9000 },
    { t: '2026-12-03T11:03:00Z', sid: 'new', decision: 'warn', rule: 'context-notice', context: 150000 },
  ].map((x) => JSON.stringify(x)).join('\n') + '\n' });
  const r = spawnSync(process.execPath, [path.join(KIT, 'tokens.mjs'), d, '--savings', '--json'], { encoding: 'utf8', env: { ...process.env, CLAUDE_PLUGIN_DATA: tmp('none') } });
  const j = JSON.parse(r.stdout);
  assert.equal(j.session, 'new'); assert.equal(j.squeezed, 1); assert.equal(j.sqBefore, 10000); assert.equal(j.outlined, 1); assert.equal(j.failDumps, 1); assert.equal(j.peak, 150000);
  assert.equal(j.keptOutTokens, Math.round(9000 / 3.6));
  const all = JSON.parse(spawnSync(process.execPath, [path.join(KIT, 'tokens.mjs'), d, '--savings', '--all', '--json'], { encoding: 'utf8', env: { ...process.env, CLAUDE_PLUGIN_DATA: tmp('none') } }).stdout);
  assert.equal(all.squeezed, 2);
});

test('token-bench passes (no fact lost) and the plugin wires the new hook events', () => {
  const r = spawnSync(process.execPath, [path.join(SKILL, 'scripts', 'token-bench.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr); assert.match(r.stdout, /token-bench: PASS/);
  const outDir = tmp('plug');
  const b = spawnSync(process.execPath, [path.join(SKILL, 'scripts', 'build-plugin.mjs'), outDir, '--json'], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const h = JSON.parse(fs.readFileSync(path.join(outDir, 'ccm-plugin', 'hooks', 'hooks.json'), 'utf8')).hooks;
  assert.match(h.PostToolUseFailure[0].hooks[0].command, /post-fail --plugin/);
  assert.match(h.PreCompact[0].hooks[0].command, /pre-compact --plugin/);
  const scout = fs.readFileSync(path.join(outDir, 'ccm-plugin', 'agents', 'ultron-scout.md'), 'utf8');
  assert.match(scout, /omitClaudeMd: true/);
});
