// Regression tests for the 6.1 additions: ecosystem gates, workspaces, mobile translation, PR body, load, visual,
// optional scanners, plugin-mode hooks, plugin build and the eval suite. Toolchain-dependent tests skip when absent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KIT = path.join(SKILL, 'kit');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), `ultron-${p}-`));
const node = (args, opts = {}) => spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 300_000, ...opts });
const has = (bin, args = ['--version']) => spawnSync(bin, args, { encoding: 'utf8', timeout: 30_000, shell: process.platform === 'win32' }).status === 0;
const write = (dir, files) => { for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), c); } return dir; };
const gate = (dir) => { const r = node([path.join(KIT, 'gate.mjs'), dir, '--json'], { cwd: dir }); return JSON.parse(r.stdout.trim().split('\n').pop()); };

test('gate: Go project passes, an empty Go suite is NOT_RUN(empty), a failing Go test is FAIL', { skip: !has('go', ['version']) && 'go not installed' }, () => {
  const ok = write(tmp('go'), { 'go.mod': 'module ex.com/a\n\ngo 1.21\n', 'a.go': 'package a\n\nfunc Add(x, y int) int { return x + y }\n', 'a_test.go': 'package a\n\nimport "testing"\n\nfunc TestAdd(t *testing.T) { if Add(1, 2) != 3 { t.Fatal("x") } }\n' });
  assert.equal(gate(ok).verdict.state, 'PASS');
  const empty = write(tmp('go'), { 'go.mod': 'module ex.com/b\n\ngo 1.21\n', 'b.go': 'package b\n\nfunc B() int { return 1 }\n' });
  const e = gate(empty); assert.equal(e.verdict.state, 'NOT_RUN'); assert.equal(e.steps.find((s) => s.name === 'go-test').reason, 'empty');
  const bad = write(tmp('go'), { 'go.mod': 'module ex.com/c\n\ngo 1.21\n', 'c.go': 'package c\n\nfunc C() int { return 1 }\n', 'c_test.go': 'package c\n\nimport "testing"\n\nfunc TestC(t *testing.T) { if C() != 2 { t.Fatal("x") } }\n' });
  assert.equal(gate(bad).verdict.state, 'FAIL');
});

test('gate: a missing toolchain is NOT_RUN(unavailable), never PASS or FAIL', () => {
  const d = write(tmp('dn'), { 'app.csproj': '<Project Sdk="Microsoft.NET.Sdk"></Project>\n' });
  const r = node([path.join(KIT, 'gate.mjs'), d, '--json'], { cwd: d, env: { ...process.env, PATH: path.dirname(process.execPath) } });
  const j = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.equal(j.verdict.state, 'NOT_RUN'); assert.equal(j.verdict.reason, 'unavailable');
});

test('gate: PHP syntax errors FAIL the php-lint step', { skip: !has('php') && 'php not installed' }, () => {
  const d = write(tmp('php'), { 'ok.php': '<?php echo 1;\n', 'bad.php': '<?php function x( {\n' });
  const j = gate(d); assert.equal(j.steps.find((s) => s.name === 'php-lint').state, 'FAIL');
});

test('gate: workspace scripts run inside each owning workspace (monorepo)', () => {
  const d = write(tmp('mono'), {
    'package.json': JSON.stringify({ name: 'm', private: true, workspaces: ['packages/*'] }),
    'packages/a/package.json': JSON.stringify({ name: 'a', scripts: { test: 'node --test' } }),
    'packages/a/t.test.mjs': "import {test} from 'node:test'; test('x', () => {});\n",
    'packages/b/package.json': JSON.stringify({ name: 'b', scripts: { lint: 'node -e "process.exit(0)"' } }),
  });
  const j = gate(d);
  assert.deepEqual(j.steps.map((s) => `${s.name}:${s.state}`).sort(), ['lint@packages/b:PASS', 'test@packages/a:PASS']);
  assert.equal(j.verdict.state, 'PASS');
});

test('mobile: features become Maestro flows; browser-only steps are refused, never skipped', async () => {
  const { toMaestro } = await import(path.join(KIT, 'mobile.mjs'));
  const ok = toMaestro({ id: 'M1', title: 'Login', steps: ['goto /', 'fill "Phone" = 0555', 'click testid:login', 'expect "Welcome"', 'expect no "Error"', 'press Enter'] }, { appId: 'com.x.app' });
  assert.deepEqual(ok.problems, []);
  assert.match(ok.yaml, /^appId: com\.x\.app\n/);
  for (const line of ['- tapOn: "Phone"', '- inputText: "0555"', '- tapOn: { id: "login" }', '- assertVisible: "Welcome"', '- assertNotVisible: "Error"', '- pressKey: Enter']) assert.ok(ok.yaml.includes(line), line);
  assert.equal((ok.yaml.match(/launchApp/g) || []).length, 1, 'goto / right after launch is not repeated');
  const bad = toMaestro({ id: 'M2', steps: ['click css:.x', 'GET /api -> 200', 'goto /deep'] }, { appId: 'a' });
  assert.equal(bad.problems.length, 3);
});

test('pr: body lists features, verdicts and flags gate evidence older than the code', () => {
  const d = write(tmp('pr'), { 'features.json': JSON.stringify({ features: [{ id: 'F1', title: 'Home', steps: ['goto /'], passes: false, evidence: null }] }), 'a.txt': '1' });
  const g = (...a) => spawnSync('git', a, { cwd: d, encoding: 'utf8' });
  g('init', '-q', '-b', 'main'); g('add', '-A'); g('-c', 'user.email=a@b', '-c', 'user.name=u', 'commit', '-qm', 'init');
  g('checkout', '-qb', 'feat/x'); fs.writeFileSync(path.join(d, 'a.txt'), '2'); g('-c', 'user.email=a@b', '-c', 'user.name=u', 'commit', '-qam', 'Change a');
  fs.mkdirSync(path.join(d, '.ultron'), { recursive: true });
  fs.writeFileSync(path.join(d, '.ultron', 'state.json'), JSON.stringify({ lastGate: { at: new Date().toISOString(), verdict: { state: 'PASS' }, ok: true, fp: 'old' } }));
  const r = node([path.join(KIT, 'pr.mjs'), d, '--json'], { cwd: d });
  const j = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.equal(j.title, 'Change a'); assert.equal(j.base, 'main');
  const body = fs.readFileSync(path.join(d, j.body), 'utf8');
  assert.match(body, /\| F1 \| Home \| TODO/); assert.match(body, /code changed since this run/); assert.match(body, /\| visual \| NOT_RUN/);
});

test('load: measures a local server, FAILs over budget, refuses a remote host without consent', async () => {
  // The server runs in a child process: spawnSync below blocks this process's event loop.
  const { spawn } = await import('node:child_process');
  const child = spawn(process.execPath, ['-e', "require('http').createServer((q,s)=>s.end('ok')).listen(0,'127.0.0.1',function(){console.log(this.address().port)})"], { stdio: ['ignore', 'pipe', 'inherit'] });
  const port = await new Promise((r) => child.stdout.once('data', (b) => r(String(b).trim())));
  const d = tmp('load');
  const call = (base, extra = []) => JSON.parse(node([path.join(KIT, 'load.mjs'), d, '--base', base, '--duration', '1', '--warmup', '0', '--concurrency', '4', '--json', ...extra], { timeout: 60_000 }).stdout.trim().split('\n').pop());
  try {
    const ok = call(`http://127.0.0.1:${port}`); assert.equal(ok.verdict.state, 'PASS'); assert.ok(ok.stats.requests > 10); assert.equal(ok.stats.errorRate, 0);
    assert.equal(call(`http://127.0.0.1:${port}`, ['--p95', '0.0001']).verdict.state, 'FAIL');
    assert.equal(call('https://example.com').verdict.state, 'NOT_RUN');
  } finally { child.kill(); }
});

test('preflight: installed scanners are folded in; missing ones are NOT_RUN', { skip: process.platform === 'win32' && 'POSIX stub scripts' }, () => {
  const d = write(tmp('scan'), { 'package.json': '{"name":"s"}', 'src/a.js': 'export const a = 1;\n' });
  const bin = tmp('bin');
  write(bin, {
    gitleaks: '#!/bin/sh\n[ "$1" = version ] && { echo 8; exit 0; }\nwhile [ $# -gt 0 ]; do [ "$1" = --report-path ] && { shift; o="$1"; }; shift; done\nprintf \'[{"RuleID":"generic-api-key","Description":"Generic API Key","File":"src/a.js","StartLine":1}]\' > "$o"\n',
    semgrep: '#!/bin/sh\n[ "$1" = --version ] && { echo 1; exit 0; }\nprintf \'{"results":[{"check_id":"js.xss","path":"src/a.js","start":{"line":1},"extra":{"message":"XSS","severity":"ERROR"}}]}\'\n',
  });
  for (const f of ['gitleaks', 'semgrep']) fs.chmodSync(path.join(bin, f), 0o755);
  node([path.join(KIT, 'preflight.mjs'), d, '--no-deps', '--json'], { cwd: d, env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` } });
  const rep = JSON.parse(fs.readFileSync(path.join(d, '.ultron', 'reports', 'preflight.json'), 'utf8'));
  const rules = new Set(rep.findings.map((f) => f.rule));
  assert.ok(rules.has('X.gitleaks') && rules.has('X.semgrep'), [...rules].join(','));
  assert.ok(rep.notRun.some((n) => /osv-scanner/.test(n)));
});

test('hook plugin mode: guards everywhere, silent and write-free in projects that did not opt in, defers to project hooks', () => {
  const plain = write(tmp('plain'), { '.env': 'K=1\n' });
  const data = tmp('pdata');
  const hook = (dir, mode, payload) => spawnSync(process.execPath, [path.join(KIT, 'hook.mjs'), mode, '--plugin'], { input: JSON.stringify(payload), encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir, CLAUDE_PLUGIN_DATA: data } });
  const deny = hook(plain, 'pre-bash', { tool_name: 'Bash', tool_input: { command: 'cat .env' } });
  assert.match(deny.stdout, /"permissionDecision":"deny"/);
  assert.equal(hook(plain, 'session', { source: 'startup' }).stdout, '');
  assert.equal(hook(plain, 'stop', { last_assistant_message: 'done' }).stdout, '');
  assert.equal(fs.existsSync(path.join(plain, '.ultron')), false, 'nothing written into a project that did not opt in');
  assert.ok(fs.existsSync(path.join(data, 'logs', 'hooks.jsonl')));
  const opted = write(tmp('opted'), { 'features.json': JSON.stringify({ features: [] }) });
  assert.match(hook(opted, 'session', { source: 'startup' }).stdout, /ULTRON/);
  const own = write(tmp('own'), { '.claude/settings.json': JSON.stringify({ hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: 'node "${CLAUDE_PROJECT_DIR}/.claude/ultron/hook.mjs" pre-bash' }] }] } }), '.env': 'K=1\n' });
  assert.equal(hook(own, 'pre-bash', { tool_name: 'Bash', tool_input: { command: 'cat .env' } }).stdout, '', 'project hooks own the decision');
});

test('build-plugin: one plugin + marketplace with hooks, core agents, commands, evals and the skill verbatim', () => {
  const out = tmp('plugin');
  const r = node([path.join(SKILL, 'scripts', 'build-plugin.mjs'), out, '--json']);
  const j = JSON.parse(r.stdout.trim()); const root = j.root;
  const pj = JSON.parse(fs.readFileSync(path.join(root, '.claude-plugin', 'plugin.json'), 'utf8'));
  const pkg = JSON.parse(fs.readFileSync(path.join(SKILL, 'PACKAGE.json'), 'utf8'));
  assert.equal(pj.name, 'ccm'); assert.equal(pj.version, pkg.version);
  const mp = JSON.parse(fs.readFileSync(path.join(root, '.claude-plugin', 'marketplace.json'), 'utf8'));
  assert.equal(mp.plugins[0].source, './');
  const hooks = JSON.parse(fs.readFileSync(path.join(root, 'hooks', 'hooks.json'), 'utf8')).hooks;
  assert.deepEqual(Object.keys(hooks).sort(), ['PostToolUse', 'PostToolUseFailure', 'PreCompact', 'PreToolUse', 'SessionStart', 'Stop']);
  assert.ok(JSON.stringify(hooks).includes('--plugin'));
  assert.deepEqual(fs.readdirSync(path.join(root, 'agents')).sort(), ['ultron-qa.md', 'ultron-reviewer.md', 'ultron-scout.md']);
  assert.ok(fs.existsSync(path.join(root, 'skills', 'ccm', 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(root, 'evals')) && !fs.existsSync(path.join(root, 'skills', 'ccm', 'evals')));
  for (const c of ['status', 'doctor', 'verify', 'pr']) assert.ok(fs.existsSync(path.join(root, 'commands', `${c}.md`)));
  if (has('claude')) { const v = spawnSync('claude', ['plugin', 'validate', root], { encoding: 'utf8', timeout: 120_000 }); assert.match(v.stdout + v.stderr, /Validation passed/); }
});

test('evals: every case has a prompt or case.yaml, at least one grader, and frontmatter that YAML can read', () => {
  const E = [path.join(SKILL, 'evals'), path.join(SKILL, '..', '..', 'evals')].find((d) => fs.existsSync(path.join(d, 'README.md'))); // skill folder, or the plugin root
  const cases = fs.readdirSync(E, { withFileTypes: true }).filter((e) => e.isDirectory() && e.name !== 'results').map((e) => e.name);
  assert.ok(cases.length >= 10);
  const PROMPT_KEYS = new Set(['schema_version', 'name', 'description', 'tags', 'plugins', 'runs', 'expected_outcome', 'model', 'max_turns', 'timeout_seconds', 'allowed_tools', 'disallowed_tools', 'append_system_prompt', 'env']);
  for (const c of cases) {
    const dir = path.join(E, c);
    assert.ok(fs.existsSync(path.join(dir, 'prompt.md')) || fs.existsSync(path.join(dir, 'case.yaml')), c);
    assert.ok(fs.readdirSync(path.join(dir, 'graders')).length >= 1, `${c} has no grader`);
    const p = path.join(dir, 'prompt.md');
    if (fs.existsSync(p)) {
      const fm = fs.readFileSync(p, 'utf8').match(/^---\n([\s\S]*?)\n---/)[1];
      for (const line of fm.split('\n').filter((l) => /^\w/.test(l))) {
        const [k, ...rest] = line.split(':'); const v = rest.join(':').trim();
        assert.ok(PROMPT_KEYS.has(k), `${c}: unknown prompt key ${k}`);
        if (/: /.test(v)) assert.match(v, /^".*"$|^\[.*\]$/, `${c}: ${k} needs quoting`);
      }
    }
    for (const s of fs.readdirSync(dir).filter((f) => f.endsWith('.sh'))) assert.match(fs.readFileSync(path.join(dir, s), 'utf8'), /^#!\/usr\/bin\/env bash\nset -e/, `${c}/${s}`);
  }
});

test('visual: records a baseline, passes unchanged, fails on a changed pixel region', { skip: !process.env.ULTRON_TEST_BROWSER && process.platform !== 'linux' && 'browser test runs on Linux CI' }, (t) => {
  const d = write(tmp('vis'), { 'package.json': JSON.stringify({ name: 'v', scripts: { start: 'node s.js' } }), 's.js': "const t=require('fs').readFileSync(__dirname+'/t.txt','utf8');require('http').createServer((q,s)=>{s.setHeader('content-type','text/html');s.end('<html lang=en><body><h1>'+t+'</h1></body></html>')}).listen(process.env.PORT,'127.0.0.1')\n", 't.txt': 'Hello' });
  const vis = (...a) => { const r = node([path.join(KIT, 'visual.mjs'), d, '--views', 'phone-light', '--json', ...a], { cwd: d }); return JSON.parse(r.stdout.trim().split('\n').pop()); };
  const first = vis();
  if (first.verdict.reason === 'unavailable') return t.skip(`NOT_RUN(unavailable): ${first.verdict.detail}`);
  assert.equal(first.verdict.reason, 'empty');
  const up = vis('--update');
  // "empty" needs no browser; recording does. No launchable browser here is NOT_RUN(unavailable), reported as a skip, never a pass.
  if (up.verdict.reason === 'unavailable') return t.skip(`NOT_RUN(unavailable): ${String(up.verdict.detail).slice(0, 160)}`);
  assert.equal(up.verdict.state, 'PASS');
  assert.equal(vis().verdict.state, 'PASS');
  fs.writeFileSync(path.join(d, 't.txt'), 'Hello, changed world');
  assert.equal(vis().verdict.state, 'FAIL');
});
