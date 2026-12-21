// Regression tests for 7.1: the eleven new domain modules and their routes, Arabic/Latin normalisation in the router,
// and the three new kit tools: flaky.mjs (repeat runs), bisect.mjs (first bad commit in a throwaway worktree) and
// mutate.mjs (mutants on changed lines in a throwaway worktree).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadRoutes, normalize, route } from '../kit/_domains.mjs';
import { maskLine, mutantsFor, changedLines, pick, langOf } from '../kit/mutate.mjs';
import { failingNames } from '../kit/flaky.mjs';

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KIT = path.join(SKILL, 'kit');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), `ultron71-${p}-`));
const write = (dir, files) => { for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), c); } return dir; };
const { NODE_TEST_CONTEXT, ...cleanEnv } = process.env;
const node = (args, opts = {}) => spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 180_000, env: cleanEnv, ...opts });
const hasGit = spawnSync('git', ['--version'], { encoding: 'utf8' }).status === 0;
const git = (cwd, ...a) => spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8' });
const routes = loadRoutes(SKILL);
const top = (text) => route({ text, root: null, routes, max: 3 }).picked.map((r) => r.id);

const NEW = ['payments-commerce', 'auth-identity', 'web3-smart-contracts', 'realtime-networking', 'speech-voice', 'observability-sre',
  'linux-servers-networking', 'data-engineering', 'numerical-gpu', 'graphics-media', 'compilers-parsers'];

test('7.1 domains: every new module exists, is routed and is listed in INDEX.md', () => {
  const index = fs.readFileSync(path.join(SKILL, 'knowledge/domains/INDEX.md'), 'utf8');
  for (const id of NEW) {
    assert.ok(routes.domains[id], `routes.json lacks ${id}`);
    assert.ok(fs.existsSync(path.join(SKILL, 'knowledge/domains', id, 'MODULE.md')), `${id}/MODULE.md missing`);
    assert.match(index, new RegExp(`\\(${id}/MODULE\\.md\\)`), `INDEX.md lacks ${id}`);
  }
  assert.ok(Object.keys(routes.domains).length >= 38);
});

test('7.1 routes: tasks land on the new domains, in English and Arabic', () => {
  const cases = [
    ['Stripe webhook marks the order paid twice', 'payments-commerce'],
    ['add passkeys and OIDC login with refresh token rotation', 'auth-identity'],
    ['audit this solidity contract for reentrancy', 'web3-smart-contracts'],
    ['websocket server drops clients behind nginx', 'realtime-networking'],
    ['voice agent with speech to text and barge-in', 'speech-voice'],
    ['add OpenTelemetry traces and an SLO alert', 'observability-sre'],
    ['harden ssh and set up a systemd service on the VPS', 'linux-servers-networking'],
    ['dbt model for the daily orders pipeline', 'data-engineering'],
    ['CUDA out of memory while training in PyTorch', 'numerical-gpu'],
    ['render a remotion short with ffmpeg', 'graphics-media'],
    ['write a parser and a language server for my DSL', 'compilers-parsers'],
    ['اصنع فيديو بـremotion', 'graphics-media'],
  ];
  for (const [task, want] of cases) assert.ok(top(task).includes(want), `${task} -> ${top(task).join(',')} (want ${want})`);
  assert.ok(!top('render a remotion short').includes('devops-cloud'), 'the verb "render" is not the Render host');
});

test('normalize: a space separates Arabic and Latin letters, so prefixed brand names still match', () => {
  assert.equal(normalize('بـremotion'), normalize('بـ remotion'));
  assert.match(normalize('بstripe'), /(^| )stripe( |$)/);
});

test('mutate: masking, operators per language, diff parsing and budget spread', () => {
  assert.equal(maskLine('if (a < b) x = "a < b" // c < d', 'js').includes('"\0\0\0\0\0"'), true);
  const js = mutantsFor('  if (age >= 18 && ok) {', 'js').map((m) => m.text.trim());
  assert.ok(js.includes('if (!(age >= 18 && ok)) {'));
  assert.ok(js.includes('if (age > 18 && ok) {'));
  assert.ok(js.includes('if (age >= 18 || ok) {'));
  assert.deepEqual(mutantsFor('const xs: Array<string> = items.map((x) => x);', 'js').filter((m) => m.op === 'boundary'), [], 'generics and arrows are not comparisons');
  assert.deepEqual(mutantsFor("import { a } from './b.js';", 'js'), []);
  const py = mutantsFor('    if total > 0 and not done:', 'py').map((m) => m.text.trim());
  assert.ok(py.includes('if not (total > 0 and not done):'));
  assert.ok(py.includes('if total > 0 or not done:'));
  assert.ok(mutantsFor('    return price * qty', 'py').some((m) => m.text.trim() === 'return None'));
  const go = mutantsFor('\tif n <= limit {', 'go').map((m) => m.text.trim());
  assert.ok(go.includes('if !(n <= limit) {'));
  assert.ok(!mutantsFor('\treturn x', 'go').some((m) => m.op === 'return'), 'Go returns are not dropped (would not compile)');
  assert.equal(langOf('a/b.tsx'), 'js'); assert.equal(langOf('x.go'), 'go'); assert.equal(langOf('README.md'), null);
  const lines = changedLines('+++ b/src/a.js\n@@ -1,0 +2,3 @@\n+x\n@@ -9 +12 @@\n+y\n+++ /dev/null\n@@ -1 +0,0 @@\n');
  assert.deepEqual([...lines.get('src/a.js')], [2, 3, 4, 12]);
  const many = [1, 2, 3].flatMap((line) => ['constant', 'boundary'].map((op) => ({ file: 'f', line, op })));
  assert.deepEqual(pick(many, 3).map((m) => `${m.line}${m.op}`), ['1boundary', '2boundary', '3boundary']);
});

test('mutate.mjs: a weak test leaves survivors, a strong test kills them; the working tree is never edited', { skip: !hasGit && 'git not installed' }, () => {
  const dir = write(tmp('mut'), {
    'package.json': JSON.stringify({ type: 'module', scripts: { test: 'node --test' } }),
    'src/age.js': 'export function isAdult(age) {\n  return false;\n}\n',
    'test/age.test.js': "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { isAdult } from '../src/age.js';\ntest('adult', () => { assert.equal(isAdult(30), true); assert.equal(isAdult(5), false); });\n",
  });
  git(dir, 'init', '-q'); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'init');
  const code = 'export function isAdult(age) {\n  return age >= 18;\n}\n';
  fs.writeFileSync(path.join(dir, 'src/age.js'), code);
  const weak = node([path.join(KIT, 'mutate.mjs'), dir, '--json']);
  const j = JSON.parse(weak.stdout);
  assert.equal(j.verdict.state, 'FAIL', weak.stdout);
  assert.ok(j.survivors.some((s) => s.line === 2 && s.op === 'boundary'), 'age > 18 survives a test that never checks 18');
  assert.equal(fs.readFileSync(path.join(dir, 'src/age.js'), 'utf8'), code, 'source untouched');
  fs.appendFileSync(path.join(dir, 'test/age.test.js'), "test('edge', () => { assert.equal(isAdult(18), true); assert.equal(isAdult(17), false); });\n");
  const strong = JSON.parse(node([path.join(KIT, 'mutate.mjs'), dir, '--json']).stdout);
  assert.equal(strong.verdict.state, 'PASS');
  assert.equal(strong.survived, 0);
  assert.equal(git(dir, 'worktree', 'list').stdout.trim().split('\n').length, 1, 'temporary worktree removed');
  const none = JSON.parse(node([path.join(KIT, 'mutate.mjs'), dir, '--base', 'HEAD', '--files', 'README.md', '--json']).stdout);
  assert.equal(none.verdict.state, 'NOT_RUN');
});

test('mutate.mjs: a red suite is NOT_RUN(baseline_red), never a score', { skip: !hasGit && 'git not installed' }, () => {
  const dir = write(tmp('red'), { 'package.json': JSON.stringify({ type: 'module', scripts: { test: 'node -e "process.exit(1)"' } }), 'src/a.js': 'export const f = (x) => x;\n' });
  git(dir, 'init', '-q'); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'init');
  fs.writeFileSync(path.join(dir, 'src/a.js'), 'export const f = (x) => x > 1;\n');
  const j = JSON.parse(node([path.join(KIT, 'mutate.mjs'), dir, '--json']).stdout);
  assert.equal(j.verdict.state, 'NOT_RUN'); assert.equal(j.verdict.reason, 'baseline_red');
});

test('flaky.mjs: stable, flaky and always-failing commands get different verdicts', () => {
  const dir = tmp('flaky');
  const run = (cmd, runs = 4) => JSON.parse(node([path.join(KIT, 'flaky.mjs'), dir, '--runs', String(runs), '--cmd', cmd, '--json']).stdout);
  const stable = run(`"${process.execPath}" -e 0`, 3);
  assert.equal(stable.verdict.state, 'PASS'); assert.equal(stable.passed, 3);
  const counter = path.join(dir, 'n');
  fs.writeFileSync(path.join(dir, 'alt.cjs'), `const fs=require('fs');const n=+(fs.existsSync(${JSON.stringify(counter)})?fs.readFileSync(${JSON.stringify(counter)},'utf8'):0);fs.writeFileSync(${JSON.stringify(counter)},String(n+1));if(n%2){console.log('not ok 1 - shared counter');process.exit(1)}`);
  const flaky = run(`"${process.execPath}" alt.cjs`);
  assert.equal(flaky.verdict.state, 'FAIL'); assert.equal(flaky.verdict.reason, 'flaky');
  assert.equal(flaky.passed, 2); assert.equal(flaky.tests[0].name, 'shared counter');
  const red = run(`"${process.execPath}" -e "process.exit(3)"`, 3);
  assert.equal(red.verdict.reason, 'always_fails');
  assert.deepEqual(failingNames('not ok 2 - adds\n--- FAIL: TestSum (0.00s)\nFAILED tests/test_a.py::test_x - assert\n  ✕ renders (5 ms)\n').sort(), ['TestSum', 'adds', 'renders', 'tests/test_a.py::test_x']);
});

test('bisect.mjs: names the first bad commit and leaves the checkout, files and bisect state untouched', { skip: !hasGit && 'git not installed' }, () => {
  const dir = tmp('bisect');
  git(dir, 'init', '-q');
  for (let i = 1; i <= 8; i++) { fs.writeFileSync(path.join(dir, 'value.txt'), i >= 5 ? `v${i} bad\n` : `v${i} ok\n`); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', `c${i}`); }
  const good = git(dir, 'rev-list', '--max-parents=0', 'HEAD').stdout.trim();
  const fifth = git(dir, 'rev-list', '--reverse', 'HEAD').stdout.trim().split('\n')[4];
  fs.appendFileSync(path.join(dir, 'value.txt'), 'local edit\n');
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'untracked\n');
  fs.writeFileSync(path.join(dir, 'check.cjs'), "process.exit(require('fs').readFileSync('value.txt','utf8').includes(' ok') ? 0 : 1)");
  const before = git(dir, 'status', '--porcelain').stdout + git(dir, 'rev-parse', 'HEAD').stdout;
  const cmd = `"${process.execPath}" check.cjs`;
  const j = JSON.parse(node([path.join(KIT, 'bisect.mjs'), dir, '--good', good, '--cmd', cmd, '--keep', 'check.cjs', '--json']).stdout);
  assert.equal(j.verdict.state, 'PASS', JSON.stringify(j));
  assert.equal(j.commit.sha, fifth);
  assert.equal(j.commit.subject, 'c5');
  assert.equal(git(dir, 'status', '--porcelain').stdout + git(dir, 'rev-parse', 'HEAD').stdout, before, 'checkout and files unchanged');
  assert.equal(git(dir, 'for-each-ref', 'refs/bisect').stdout.trim(), '', 'no bisect refs left');
  assert.ok(!fs.existsSync(path.join(dir, '.git', 'BISECT_LOG')));
  assert.equal(git(dir, 'worktree', 'list').stdout.trim().split('\n').length, 1, 'temporary worktree removed');
  const wrong = JSON.parse(node([path.join(KIT, 'bisect.mjs'), dir, '--good', 'HEAD~1', '--cmd', cmd, '--keep', 'check.cjs', '--json']).stdout);
  assert.equal(wrong.verdict.reason, 'good_fails', 'a good ref that already fails is refused instead of naming a random commit');
});
