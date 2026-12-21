// Regression tests for 7.0: domain routing (route.mjs, _domains.mjs, routes.json), path-scoped rules written by init,
// red-green proof (redgreen.mjs), the fail-loop detector and sink warnings in the hooks, the wider stack.mjs
// ecosystems, and the domain-module checks in validate-skill.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadRoutes, normalize, route, repoSignals } from '../kit/_domains.mjs';
import { sinkWarnings } from '../kit/_sinks.mjs';

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KIT = path.join(SKILL, 'kit');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), `ultron70-${p}-`));
const write = (dir, files) => { for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), c); } return dir; };
const node = (args, opts = {}) => spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 120_000, ...opts });
const hasGit = spawnSync('git', ['--version'], { encoding: 'utf8' }).status === 0;
const git = (cwd, ...a) => spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8' });
const routes = loadRoutes(SKILL);
const top = (text, root = null) => route({ text, root, routes, max: 3 }).picked.map((r) => r.id);

test('route: task words pick the right domain in English, French, Arabic and darja', () => {
  const cases = [
    ['ESP32 firmware that reads a DHT22 sensor and publishes over MQTT', 'embedded-iot'],
    ['اصنع لي تطبيق نقطة بيع يطبع وصل بالعربية', 'arabic-rtl-i18n'],
    ['Postgres migration adds an index on orders.created_at', 'databases'],
    ['write a Claude Code skill with hooks and an MCP server', 'agent-tooling'],
    ['go service panics with nil map in the handler', 'languages'],
    ['React login form loses state on refresh', 'frontend'],
    ['Flutter app crashes on Android 15 at startup', 'mobile'],
    ['Godot 4 player movement jitters at high frame rates', 'game-dev'],
    ['Chrome extension manifest v3 service worker stops', 'browser-extensions'],
    ['RAG pipeline returns wrong chunks, add evals', 'ai-llm-apps'],
    ['Dockerfile and GitHub Actions deploy to Render', 'devops-cloud'],
    ['corriger la fuite mémoire du serveur', 'performance'],
  ];
  for (const [task, want] of cases) assert.ok(top(task).includes(want), `${task} -> ${top(task).join(',')} (want ${want})`);
});

test('route: generic words do not drag tasks into the wrong domain; unknown tasks fall back to repo signals', () => {
  assert.ok(!top('go to the settings page and change the button color').includes('languages'), 'the verb "go" is not the Go language');
  assert.equal(normalize('  Ｒeact   APP '), normalize('react app'));
  const repo = write(tmp('sig'), { 'platformio.ini': '[env:esp32]\n', 'src/main.cpp': 'void setup(){}' });
  const r = route({ text: 'make it better', root: repo, routes, max: 3 });
  assert.equal(r.basis, 'repo');
  assert.equal(r.picked[0].id, 'embedded-iot');
  const sig = repoSignals(write(tmp('dep'), { 'package.json': JSON.stringify({ dependencies: { next: '16.0.0', react: '19.2.0' } }) }), routes);
  assert.ok(sig.frontend.score > 0, 'next/react deps count for frontend');
});

test('route.mjs CLI: --task, --json, --list and --module print existing module paths', () => {
  const j = JSON.parse(node([path.join(KIT, 'route.mjs'), '--task', 'Unity game save system', '--json'], { cwd: tmp('cli') }).stdout);
  assert.equal(j.basis, 'task');
  assert.equal(j.modules[0].domain, 'game-dev');
  for (const m of j.modules) assert.ok(fs.existsSync(m.module), m.module);
  const list = node([path.join(KIT, 'route.mjs'), '--list']);
  assert.equal(list.status, 0);
  for (const id of Object.keys(routes.domains)) assert.match(list.stdout, new RegExp(`^${id}\\s`, 'm'), `--list lacks ${id}`);
  const mod = node([path.join(KIT, 'route.mjs'), '--module', 'security']);
  assert.equal(mod.status, 0); assert.match(mod.stdout, /security[\\/]MODULE\.md/);
  assert.notEqual(node([path.join(KIT, 'route.mjs'), '--module', 'nope']).status, 0);
});

test('routes.json: every domain folder has a route, every extra exists, INDEX.md lists every domain', () => {
  const dir = path.join(SKILL, 'knowledge', 'domains');
  const ids = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
  assert.deepEqual(Object.keys(routes.domains).sort(), ids);
  const index = fs.readFileSync(path.join(dir, 'INDEX.md'), 'utf8');
  for (const id of ids) {
    assert.ok(index.includes(`(${id}/MODULE.md)`), `INDEX.md lacks ${id}`);
    for (const x of Object.keys(routes.domains[id].extras || {})) assert.ok(fs.existsSync(path.join(dir, id, x)), `${id}/${x}`);
    assert.ok((routes.domains[id].words || []).length >= 3, `${id}: too few words to route by`);
  }
});

test('init: writes path-scoped domain rules for detected stacks, --no-rules skips them, uninstall removes them', () => {
  const init = (d, ...f) => node([path.join(SKILL, 'scripts', 'init.mjs'), d, ...f]);
  const a = write(tmp('rules'), { 'package.json': JSON.stringify({ name: 'a', dependencies: { next: '16.0.0', react: '19.2.0', prisma: '7.0.0' } }), 'app/page.tsx': 'export default function P(){return null}', 'prisma/schema.prisma': 'datasource db { provider = "postgresql" url = env("DATABASE_URL") }' });
  assert.equal(init(a).status, 0);
  const rules = path.join(a, '.claude', 'rules');
  const made = fs.readdirSync(rules).filter((f) => /^ultron-.+\.md$/.test(f));
  assert.ok(made.includes('ultron-frontend.md'), made.join(','));
  const fr = fs.readFileSync(path.join(rules, 'ultron-frontend.md'), 'utf8');
  assert.match(fr, /^---\npaths:/); assert.match(fr, /route\.mjs --module frontend/);
  assert.ok(fs.existsSync(path.join(a, '.claude', 'ultron', 'route.mjs')) && fs.existsSync(path.join(a, '.claude', 'ultron', 'routes.json')));
  assert.equal(init(a, '--uninstall').status, 0);
  assert.equal(fs.existsSync(rules) ? fs.readdirSync(rules).filter((f) => /^ultron-/.test(f)).length : 0, 0);
  const b = write(tmp('norules'), { 'package.json': JSON.stringify({ name: 'b', dependencies: { react: '19.2.0' } }), 'src/App.tsx': 'x' });
  assert.equal(init(b, '--no-rules').status, 0);
  assert.ok(!fs.existsSync(path.join(b, '.claude', 'rules')) || !fs.readdirSync(path.join(b, '.claude', 'rules')).some((f) => /^ultron-/.test(f)));
});

test('redgreen: a test that fails before the fix and passes after is PASS; a test that was already green is FAIL; no git is NOT_RUN', { skip: !hasGit && 'git not installed' }, () => {
  const rg = (d, ...f) => { const r = node([path.join(KIT, 'redgreen.mjs'), d, '--cmd', 'node --test {files}', '--json', ...f], { cwd: d }); return { status: r.status, v: JSON.parse(r.stdout.trim().split('\n').pop()) }; };
  const a = write(tmp('rg1'), { 'package.json': '{"name":"rg","type":"module"}', 'src/m.mjs': 'export const add = (a, b) => a - b;\n' });
  git(a, 'init', '-q'); git(a, 'add', '-A'); git(a, 'commit', '-qm', 'base');
  write(a, { 'src/m.mjs': 'export const add = (a, b) => a + b;\n', 'test/m.test.mjs': "import test from 'node:test'; import assert from 'node:assert'; import { add } from '../src/m.mjs';\ntest('add', () => assert.equal(add(2, 3), 5));\n" });
  const r1 = rg(a);
  assert.equal(r1.v.verdict ? r1.v.verdict.state : r1.v.state, 'PASS', JSON.stringify(r1.v).slice(0, 400));
  assert.equal(r1.status, 0);
  assert.equal(git(a, 'worktree', 'list').stdout.trim().split('\n').length, 1, 'temporary worktree removed');

  const b = write(tmp('rg2'), { 'package.json': '{"name":"rg","type":"module"}', 'src/m.mjs': 'export const add = (a, b) => a + b;\n' });
  git(b, 'init', '-q'); git(b, 'add', '-A'); git(b, 'commit', '-qm', 'base');
  write(b, { 'src/m.mjs': '// renamed nothing\nexport const add = (a, b) => a + b;\n', 'test/m.test.mjs': "import test from 'node:test'; import assert from 'node:assert'; import { add } from '../src/m.mjs';\ntest('add', () => assert.equal(add(2, 3), 5));\n" });
  const r2 = rg(b);
  assert.equal(r2.v.verdict ? r2.v.verdict.state : r2.v.state, 'FAIL', 'a test that passes before the fix does not catch the bug');
  assert.equal(r2.status, 1);

  const c = write(tmp('rg3'), { 'src/m.mjs': 'x', 'test/m.test.mjs': 'y' });
  const r3 = rg(c);
  const v3 = r3.v.verdict || r3.v;
  assert.equal(v3.state, 'NOT_RUN'); assert.equal(v3.reason, 'no_git'); assert.equal(r3.status, 2);
});

test('hooks: the same failure a third time warns once (loop guard), different errors do not, loopGuard:false silences it', () => {
  const run = (proj, data, n, err) => { let last = null; for (let i = 0; i < n; i++) last = node([path.join(KIT, 'hook.mjs'), 'post-fail', '--plugin'], { input: JSON.stringify({ session_id: 's1', tool_name: 'Bash', tool_input: { command: 'npm run build' }, error: typeof err === 'function' ? err(i) : err }), env: { ...process.env, CLAUDE_PROJECT_DIR: proj, CLAUDE_PLUGIN_DATA: data } }); return last; };
  const p = tmp('loop'); const data = tmp('loopdata');
  const outs = [];
  for (let i = 1; i <= 3; i++) outs.push(run(p, data, 1, `Error: Cannot find module foo at line ${i}\n`).stdout);
  assert.equal(outs[0].trim(), ''); assert.equal(outs[1].trim(), '');
  assert.match(outs[2], /failed 3 times with the same error/);
  const q = tmp('loop2'); const data2 = tmp('loopdata2');
  const o = run(q, data2, 3, (i) => `Error: totally different problem number ${'abc'[i]}\n`).stdout;
  assert.doesNotMatch(o, /failed 3 times/);
  const r = write(tmp('loop3'), { '.claude/ultron/config.json': JSON.stringify({ loopGuard: false }) });
  assert.doesNotMatch(run(r, tmp('loopdata3'), 3, 'Error: same\n').stdout, /failed 3 times/);
});

test('sinks: risky code is flagged once with a fix hint, a reasoned ultron-ignore and tests are silent, prose is skipped', () => {
  const ids = (f, t) => sinkWarnings(f, t).map((w) => w.id);
  assert.ok(ids('src/a.js', 'el.innerHTML = userInput;').includes('xss-sink'));
  assert.ok(ids('app/db.py', 'q = "SELECT * FROM u WHERE id=" + uid').includes('sql-concat'));
  assert.ok(ids('srv/x.ts', 'exec(`git log ${branch}`)').includes('shell-inject'));
  assert.ok(ids('srv/x.ts', 'https.request({ rejectUnauthorized: false })').includes('tls-off'));
  assert.deepEqual(ids('app/db.py', 'requests.get(u, verify=False)  # ultron-ignore tls-off: local test server'), []);
  assert.deepEqual(ids('tests/a.test.js', 'el.innerHTML = x'), []);
  assert.deepEqual(ids('README.md', 'el.innerHTML = userInput'), []);
  const p = tmp('sinkhook');
  const r = node([path.join(KIT, 'hook.mjs'), 'post-edit', '--plugin'], { input: JSON.stringify({ session_id: 's', tool_name: 'Write', tool_input: { file_path: path.join(p, 'a.js'), content: 'el.innerHTML = userInput;\n' } }), env: { ...process.env, CLAUDE_PROJECT_DIR: p, CLAUDE_PLUGIN_DATA: tmp('sinkdata') } });
  assert.equal(r.status, 0, 'advisory, never blocking');
  assert.match(r.stdout, /xss-sink/);
  const md = node([path.join(KIT, 'hook.mjs'), 'post-edit', '--plugin'], { input: JSON.stringify({ session_id: 's', tool_name: 'Write', tool_input: { file_path: path.join(p, 'NOTES.md'), content: 'use @ts-' + 'ignore and eval(x) and catch (e) {}' } }), env: { ...process.env, CLAUDE_PROJECT_DIR: p, CLAUDE_PLUGIN_DATA: tmp('sinkdata2') } });
  assert.equal(md.status, 0); assert.equal(md.stdout.trim(), '', 'prose about code is not code');
});

test('stack: non-JS ecosystems report versions and end-of-life traps', () => {
  const st = (files) => node([path.join(KIT, 'stack.mjs'), '--json'], { cwd: write(tmp('stk'), files) });
  const out = (files) => { const r = st(files); return r.stdout + r.stderr; };
  assert.match(out({ 'go.mod': 'module x\n\ngo 1.23\n' }), /go/i);
  assert.match(out({ 'x.csproj': '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup></Project>' }), /net8|end of support|out of support/i);
  assert.match(out({ 'composer.json': JSON.stringify({ require: { php: '^8.1' } }) }), /8\.1|8\.2/);
  assert.match(out({ 'platformio.ini': '[env:esp32dev]\nplatform = espressif32\nframework = arduino\n' }), /platformio|espressif/i);
  assert.match(out({ 'manifest.json': JSON.stringify({ manifest_version: 2, name: 'x', version: '1' }) }), /MV2|manifest_version 2|Manifest V2/i);
  assert.match(out({ 'package.json': JSON.stringify({ name: 'x', engines: { node: '18.x' } }) }), /node/i);
});

test('validate-skill: catches a domain module that lost a section, its sources, or its route', () => {
  const copy = tmp('vs');
  fs.cpSync(SKILL, copy, { recursive: true, filter: (s) => !/node_modules|\.git$/.test(s) });
  const mod = path.join(copy, 'knowledge', 'domains', 'git', 'MODULE.md');
  fs.writeFileSync(mod, fs.readFileSync(mod, 'utf8').replace(/^## Failure catalog[\s\S]*?(?=^## )/m, '').replace(/^## Sources[\s\S]*$/m, '## Sources\n- none\n'));
  const r = node([path.join(copy, 'scripts', 'validate-skill.mjs'), copy, '--json']);
  const j = JSON.parse(r.stdout);
  assert.equal(j.state, 'FAIL');
  assert.ok(j.problems.some((p) => /domain git: MODULE\.md lacks sections: Failure catalog/.test(p)), j.problems.join('\n'));
  assert.ok(j.problems.some((p) => /domain git: fewer than 2 source links/.test(p)));
});
