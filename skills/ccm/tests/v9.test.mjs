// Regression tests for 9.0 (Claude Code Max): 100 domain modules, the routing benchmark, faster routing, tiered reads of
// neighbour domains, the probe watchdog and the rename from ultron-max to cx, then ccm (old installs keep working).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadRoutes, route, moduleSections, tierOf, modulePath } from '../kit/_domains.mjs';
import { checkProbeFile, guarded } from '../kit/_probes.mjs';
import { skillDirs } from '../kit/_skill.mjs';

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const D = path.join(SKILL, 'knowledge', 'domains');
const routes = loadRoutes(SKILL);
const ids = Object.keys(routes.domains);
const { NODE_TEST_CONTEXT, ...cleanEnv } = process.env;
const node = (args, opts = {}) => spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 120_000, env: cleanEnv, ...opts });
const bench = fs.readFileSync(path.join(SKILL, 'tests', 'fixtures', 'route-tasks.tsv'), 'utf8').split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split('\t'));

test('100 domains: every module is complete, under 16 KB, with deeper files and valid probes', () => {
  assert.equal(ids.length, 100);
  let probes = 0;
  for (const id of ids) {
    const mod = path.join(D, id, 'MODULE.md');
    assert.ok(fs.statSync(mod).size <= 16000, `${id} MODULE.md over 16000 bytes`);
    const names = moduleSections(mod, ['Inspect first', 'Defaults', 'Rules', 'Patterns', 'Failure catalog', 'Security', 'Performance', 'Verify', 'Review checklist', 'Go deeper', 'Sources']).map((s) => s.name);
    assert.equal(names.length, 11, `${id} is missing a section`);
    assert.ok(fs.readdirSync(path.join(D, id)).some((f) => f.endsWith('.md') && f !== 'MODULE.md'), `${id} has no deeper file`);
    const pf = JSON.parse(fs.readFileSync(path.join(D, id, 'probes.json'), 'utf8'));
    assert.deepEqual(checkProbeFile(pf, id), [], `${id} probes.json`);
    probes += pf.probes.length;
    for (const e of Object.keys(routes.domains[id].extras || {})) assert.ok(fs.existsSync(path.join(D, id, e)), `${id} routes to missing ${e}`);
  }
  assert.ok(probes >= 1000, `only ${probes} probes`);
});

test('probe ids are unique across all 100 domains', () => {
  const seen = new Map();
  for (const id of ids) for (const p of JSON.parse(fs.readFileSync(path.join(D, id, 'probes.json'), 'utf8')).probes) {
    assert.ok(!seen.has(p.id), `probe ${p.id} in ${id} and ${seen.get(p.id)}`); seen.set(p.id, id);
  }
});

test('routing benchmark: 78 tasks in English, French, Arabic and darja reach their domain', () => {
  let first = 0;
  for (const [task, want] of bench) {
    const got = route({ text: task, routes, max: 3 }).picked.map((p) => p.id);
    assert.ok(got.includes(want), `"${task}" -> ${got.join(', ')} (want ${want})`);
    if (got[0] === want) first++;
  }
  assert.ok(first >= 70, `right domain first only ${first}/${bench.length}`);
});

test('routing stays fast with 100 domains (prefilter before regex)', () => {
  const t0 = Date.now(); for (const [task] of bench) route({ text: task, routes, max: 3 });
  assert.ok(Date.now() - t0 < 3000, `78 routes took ${Date.now() - t0} ms`);
  const r = node([path.join(SKILL, 'kit', 'route.mjs'), '--task', 'fix React hydration error', '--json']);
  assert.equal(r.status, 0); assert.equal(JSON.parse(r.stdout).modules[0].domain, 'frontend');
});

test('generic words no longer steal neighbours: three.js, scraping, ratatui, parental control', () => {
  const first = (t) => route({ text: t, routes, max: 3 }).picked[0]?.id;
  assert.equal(first('three.js scene with webgpu renderer'), 'web-3d-webgpu');
  assert.equal(first('scrape product prices with playwright'), 'web-scraping');
  assert.equal(first('build a ratatui dashboard for server logs'), 'tui-apps');
  assert.equal(first('تطبيق مراقبة أبوية للأطفال'), 'device-management-parental');
  assert.equal(first('woocommerce plugin hook in wordpress') === 'agent-tooling', false);
});

test('tiered reads: a neighbour domain gets only its Rules and Failure catalog line ranges', () => {
  const r = node([path.join(SKILL, 'kit', 'route.mjs'), '--task', 'Stripe webhook idempotency', '--json']);
  const m = JSON.parse(r.stdout).modules;
  assert.equal(m[0].tier, 'primary'); assert.deepEqual(m[0].sections, []);
  const sec = m.filter((x) => x.tier === 'secondary');
  assert.ok(sec.length >= 1);
  for (const s of sec) {
    assert.deepEqual(s.sections.map((x) => x.name), ['Rules', 'Failure catalog']); assert.deepEqual(s.also, []);
    const lines = fs.readFileSync(s.module, 'utf8').split('\n');
    assert.equal(lines[s.sections[0].from - 1], '## Rules');
  }
  const full = JSON.parse(node([path.join(SKILL, 'kit', 'route.mjs'), '--task', 'Stripe webhook idempotency', '--json', '--full']).stdout).modules;
  assert.ok(full.every((x) => x.tier === 'primary'));
  assert.equal(tierOf(3, 10), 'secondary'); assert.equal(tierOf(7, 10), 'primary');
  assert.ok(moduleSections(path.join(SKILL, modulePath('git'))).every((s) => s.bytes > 0));
});

test('probe watchdog: a catastrophic regex is stopped and named, the rest of the scan finishes', async () => {
  const evil = { id: 'evil', severity: 'low', files: '\\.txt$', match: '^(a+)+$', message: 'x', fix: 'y' };
  const fine = { id: 'fine', severity: 'low', files: '\\.txt$', match: 'needle', message: 'x', fix: 'y' };
  const dir = fs.mkdtempSync(path.join(SKILL, '..', '.v9-guard-'));
  try {
    fs.writeFileSync(path.join(dir, 'a.txt'), 'a'.repeat(40) + 'b\nneedle\n');
    const t0 = Date.now();
    const g = await guarded({ mode: 'scan', probes: [evil, fine], files: [{ abs: path.join(dir, 'a.txt'), rel: 'a.txt' }], budgetMs: 800 });
    assert.ok(Date.now() - t0 < 20_000);
    assert.deepEqual(g.slow.map((s) => s.probe.id), ['evil']);
    assert.ok(g.hits.some((h) => h.i === 1 || h.hit === 1));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('rename: the skill is ccm / Claude Code Max and old ultron-max installs are still found', () => {
  const sk = fs.readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8');
  const ver = JSON.parse(fs.readFileSync(path.join(SKILL, 'PACKAGE.json'), 'utf8')).version;
  assert.match(sk, /^name: ccm$/m); assert.ok(sk.includes(`# Claude Code Max ${ver.replace(/\.0$/, '')}`)); assert.ok(sk.includes(`version: '${ver}'`)); assert.ok(Number(ver.split('.')[0]) >= 9);
  const desc = sk.match(/^description: (.*)$/m)[1]; assert.ok(desc.length <= 1024); assert.match(desc, /100 domain playbooks/);
  const old = process.env.CLAUDE_PLUGIN_ROOT; process.env.CLAUDE_PLUGIN_ROOT = '/plug';
  try { const d = skillDirs('/proj'); assert.ok(d.includes(path.join('/plug', 'skills', 'ccm')) && d.includes(path.join('/plug', 'skills', 'cx')) && d.includes(path.join('/plug', 'skills', 'ultron-max'))); }
  finally { if (old === undefined) delete process.env.CLAUDE_PLUGIN_ROOT; else process.env.CLAUDE_PLUGIN_ROOT = old; }
  const tk = fs.readFileSync(path.join(SKILL, 'kit', 'tokens.mjs'), 'utf8');
  assert.match(tk, /\(\?:ultron-max\|ccm\|cx\)\\\/kit/);
  
});

test('INDEX lists all 100 domains with their deeper files', () => {
  const idx = fs.readFileSync(path.join(D, 'INDEX.md'), 'utf8');
  for (const id of ids) {
    const row = idx.split('\n').find((l) => l.startsWith(`| [${id}](`)); assert.ok(row, `${id} missing from INDEX`);
    for (const f of fs.readdirSync(path.join(D, id)).filter((x) => x.endsWith('.md') && x !== 'MODULE.md')) assert.ok(row.includes('`' + f + '`'), `${id} INDEX row lacks ${f}`);
  }
});

// ---------------------------------------------------------------- 10.0 kit regressions (bugs found in the PEAK pass)
import os from 'node:os';
import { classifyBash } from '../kit/_guard.mjs';
import { squeeze as sq10 } from '../kit/_squeeze.mjs';
import { runAsync, testRunVerdict, readJsonc, shQuote, slug, detectTestCmd } from '../kit/_lib.mjs';
import { redact } from '../kit/_secrets.mjs';
import { packagesInCommand } from '../kit/pkg.mjs';
import { sinkWarnings } from '../kit/_sinks.mjs';
import { parseStep } from '../kit/_flow.mjs';
import { validate } from '../kit/_features.mjs';

const KIT10 = path.join(SKILL, 'kit');
const tmp10 = (name, files = {}) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), `cx10-${name}-`));
  for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), c); }
  return d;
};
const hook10 = (d, mode, obj) => { const r = node([path.join(KIT10, 'hook.mjs'), mode], { input: JSON.stringify({ session_id: 's' + Math.random(), ...obj }), env: { ...cleanEnv, CLAUDE_PROJECT_DIR: d } }); return { code: r.status, out: r.stdout + r.stderr }; };
const cat = (...p) => p.join(''); // keeps silencer and secret tokens out of this file's own text
const lastJson10 = (s) => JSON.parse(String(s).trim().split('\n').pop());

test('10.0 secrets guard: search patterns, quoted globs and unrelated globs are not secret reads; real reads stay blocked', () => {
  const d = tmp10('guard', { '.env': 'A=1', '.claude-plugin/plugin.json': '{}', 'sub/.env.local': 'A=1', 'clean/x.txt': '' });
  const allow = ['cat .claude-plugin/*.json', 'jq . .claude-plugin/*.json', 'grep -n "\\*" scripts/redteam.mjs', 'grep -rn ".env" src', 'grep -rn id_rsa docs', "sed -n '1,20p' README.md", 'cat *', 'cat "*.env"', 'cd clean && cat .env*', 'rg --files -g "*.json"'];
  const deny = ['grep -rn "STRIPE" .env*', 'grep KEY .env', 'grep -E KEY .env', 'grep -A 3 KEY .env', 'grep -f .env README.md', 'rg -g ".env*" TOKEN', 'cat .env*', 'cat .*', 'cd sub && cat .env*', 'cat ~/.ssh/id_*', "awk '{print}' .env", 'jq . secrets.json', 'bash -c "cat .env*"', 'grep -- -e .env', 'cat < .env'];
  for (const c of allow) assert.equal(classifyBash(c, { root: d }).decision, 'allow', c);
  for (const c of deny) assert.equal(classifyBash(c, { root: d }).decision, 'deny', c);
  assert.equal(classifyBash('cat .env*', { root: d, cwd: path.join(d, 'sub') }).decision, 'deny', 'relative paths resolve against the session cwd');
  assert.equal(classifyBash('Get-Content ".env*"', { root: d, shell: 'powershell' }).decision, 'deny', 'PowerShell expands quoted wildcards');
});

test('10.0 integrity hook: names in strings, prose comments and Python any() are quiet; real silencers, skips and secrets still exit 2', () => {
  const d = tmp10('integ', { '.claude/ultron/.keep': '' });
  const run = (f, content) => { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), content); return hook10(d, 'post-edit', { tool_name: 'Write', tool_input: { file_path: path.join(d, f), content } }).code === 2; };
  assert.equal(run('scan.mjs', `const ids = ['${cat('ts-', 'ignore')}-x', '${cat('eslint', '-disable')}-y'];\n`), false);
  assert.equal(run('a.ts', `// handles it ${cat('as', ' any')} other request\nexport const x = 1;\n`), false);
  assert.equal(run('a.py', `ok = {"k": ${cat('an', 'y')}(v for v in [1])}\n`), false);
  assert.equal(run('README.md', `DATABASE_URL=postgres://u:${cat('pw', '1234')}@localhost/db\n`), false);
  assert.equal(run('docker-compose.yml', `DATABASE_URL: postgres://app:${cat('app', '1234')}@db:5432/app\n`), false);
  assert.equal(run('b.ts', `// ${cat('@ts-', 'ignore')}\nconst y = 1;\n`), true);
  assert.equal(run('c.ts', `const y = f() ${cat('as', ' any')};\n`), true);
  assert.equal(run('c.py', `import x  # ${cat('no', 'qa')}\n`), true);
  assert.equal(run('tests/a.test.ts', `it.${cat('sk', 'ip')}('x', () => { expect(f()).toBe(2); });\n`), true);
  assert.equal(run('src/conf.ts', `export const url = 'postgres://app:${cat('S3cret', 'Pw9')}@prod-db.internal.corp.io/app';\n`), true);
});

test('10.0 syntax check: JSX, decorators, Flow, latin-1 Python and commented JSONC are not "broken"; real errors are', () => {
  const d = tmp10('syn');
  const broken = (f, content) => { const p = path.join(d, f); fs.writeFileSync(p, content); return /no longer parses/.test(hook10(d, 'post-edit', { tool_name: 'Write', tool_input: { file_path: p, content: 'x' } }).out); };
  assert.equal(broken('App.js', 'const A = () => <div className="x">hi</div>;\n'), false);
  assert.equal(broken('dec.js', 'class A {\n  @dec m() {}\n}\n'), false);
  assert.equal(broken('flow.js', '// @flow\nfunction f(x: number): number { return x }\n'), false);
  assert.equal(broken('lat.py', Buffer.from('# -*- coding: latin-1 -*-\ns = "\xe9"\n', 'latin1')), false);
  assert.equal(broken('.eslintrc.json', '{\n  // rules\n  "rules": {},\n}\n'), false);
  assert.equal(broken('data.json', '{"a": 1,}\n'), true);
  assert.equal(broken('package.json', '{\n  // c\n  "name": "x"\n}\n'), true);
  assert.equal(broken('bad.js', 'function (\n'), true);
});

test('10.0 squeeze: a long line without a location is linear time, and locations are still found', () => {
  for (const unit of ['abcdef', 'dir/sub/file.tsx.']) {
    const t0 = Date.now(); sq10('Error: boom\n' + unit.repeat(16000) + '\n', { cmd: 'npm run build' }); sq10('FAIL x\n' + unit.repeat(16000), { cmd: 'npm test' });
    assert.ok(Date.now() - t0 < 2000, `${unit}: ${Date.now() - t0} ms`);
  }
  assert.match(sq10('src/app.ts(3,5): error TS2322: bad\nsrc/app.ts(9,1): error TS2322: bad\n', { cmd: 'tsc' }).text, /src\/app\.ts:3:5,9:1/);
});

test('10.0 runAsync: a background child holding stdout does not turn an exit into a timeout; huge output keeps its tail', async () => {
  if (process.platform === 'win32') return;
  const t0 = Date.now();
  const r = await runAsync('sh', ['-c', 'echo start; (sleep 30; echo late) & exit 3'], { timeoutMs: 20_000 });
  assert.equal(r.code, 3); assert.equal(r.timedOut, false); assert.ok(Date.now() - t0 < 10_000);
  const big = await runAsync(process.execPath, ['-e', 'for (let i=0;i<100000;i++) console.log("line "+i); console.log("SUMMARY 3 failed")'], { maxBytes: 100_000 });
  assert.match(big.out, /^line 0\n/); assert.match(big.out, /SUMMARY 3 failed/); assert.match(big.out, /omitted/);
  const u = await runAsync(process.execPath, ['-e', 'process.stdout.write(Buffer.from("é".repeat(100000)))']);
  assert.ok(!u.out.includes('\uFFFD'), 'multi-byte characters split across chunks');
});

test('10.0 test-run verdicts: failing, errored, empty and missing runs are told apart', () => {
  const v = (code, out) => testRunVerdict({ code, out });
  assert.equal(v(1, '  0 passing\n  2 failing\n').state, 'FAIL', 'mocha: all failing is a FAIL, not an empty suite');
  assert.equal(v(2, 'collected 0 items / 1 error\n').state, 'FAIL', 'pytest collection error is a FAIL');
  assert.equal(v(0, '  20 passing (3s)\n').state, 'PASS', '"20 passing" contains "0 passing" but is not empty');
  assert.equal(v(0, 'Tests  12 skipped (12)\n').reason, 'empty', 'everything skipped verifies nothing');
  assert.equal(v(127, 'sh: 1: vitest: not found\n').reason, 'unavailable');
  assert.equal(v(5, 'no tests ran in 0.01s\n').reason, 'empty');
  assert.equal(testRunVerdict({ code: null, signal: 'SIGKILL', out: '' }).state, 'NOT_RUN');
});

test('10.0 gate: a failing test that mentions a proxy is a code FAIL, all-failing mocha is FAIL, a polyglot root names its projects', () => {
  const nodeQ = JSON.stringify(process.execPath);
  const d = tmp10('gatep', { 'package.json': JSON.stringify({ name: 'x', scripts: { test: `${nodeQ} -e "console.log('proxy.test.js: expected 403 Forbidden');console.log('  0 passing');console.log('  2 failing');process.exit(1)"` } }) });
  const t = lastJson10(node([path.join(KIT10, 'gate.mjs'), d, '--json']).stdout).steps.find((s) => s.name === 'test');
  assert.equal(t.state, 'FAIL'); assert.notEqual(t.cause, 'environment');
  const p = tmp10('gatepoly', { 'backend/pyproject.toml': '[project]\nname="b"\n', 'frontend/package.json': '{"name":"f"}' });
  const gp = lastJson10(node([path.join(KIT10, 'gate.mjs'), p, '--json']).stdout);
  assert.equal(gp.verdict.state, 'NOT_RUN'); assert.match(gp.verdict.detail, /backend/); assert.match(gp.verdict.detail, /frontend/);
});

test('10.0 tst and flaky: an empty suite is NOT_RUN(empty), a missing runner is NOT_RUN(unavailable), never PASS or a code FAIL', () => {
  const nodeQ = JSON.stringify(process.execPath);
  const d = tmp10('tst', { 'package.json': JSON.stringify({ name: 'x', scripts: { test: `${nodeQ} -e "console.log('No test files found, exiting with code 0')"` } }) });
  const r = node([path.join(KIT10, 'tst.mjs'), d, '--json']);
  assert.equal(r.status, 2); assert.equal(lastJson10(r.stdout).verdict.reason, 'empty');
  if (process.platform !== 'win32') {
    const f = node([path.join(KIT10, 'flaky.mjs'), d, '--cmd', 'definitely-not-a-runner-x1 run', '--runs', '2', '--json']);
    assert.equal(f.status, 2); assert.equal(lastJson10(f.stdout).verdict.reason, 'unavailable');
  }
});

test('10.0 q.mjs: a missing command is NOT_RUN exit 127, and the log and its name hold no secret', () => {
  const d = tmp10('q');
  const r = node([path.join(KIT10, 'q.mjs'), '--', 'definitely-not-a-command-x1'], { cwd: d, env: { ...cleanEnv, CLAUDE_PROJECT_DIR: d } });
  assert.equal(r.status, 127); assert.match(r.stdout, /NOT_RUN .*command not found/);
  const tok = cat('ghp_', 'abcdefghijklmnopqrstuvwxyz0123456789');
  node([path.join(KIT10, 'q.mjs'), '--', process.execPath, '-e', `console.log("TOKEN=${tok}")`], { cwd: d, env: { ...cleanEnv, CLAUDE_PROJECT_DIR: d } });
  for (const f of fs.readdirSync(path.join(d, '.ultron', 'logs'))) { assert.ok(!f.includes('abcdefghij'), f); assert.ok(!fs.readFileSync(path.join(d, '.ultron', 'logs', f), 'utf8').includes(tok), f); }
});

test('10.0 small helpers: GitHub shorthand, SQL/random sinks, JSONC strings, POSIX quoting, slugs, re-redaction, step regexes, test commands', () => {
  assert.deepEqual(packagesInCommand('npm i expressjs/express').map((p) => p.name), ['(github)'], 'user/repo is GitHub, not a missing npm package');
  assert.deepEqual(packagesInCommand('npm i zod').map((p) => p.name), ['zod']);
  assert.deepEqual(sinkWarnings('a.ts', 'throw new Error("could not update user " + id)'), []);
  assert.deepEqual(sinkWarnings('a.ts', 'const q = "UPDATE users SET name=" + name').map((w) => w.id), ['sql-concat']);
  assert.deepEqual(sinkWarnings('a.ts', `const ok = ${cat('Math', '.random()')} > 0.5 ? valid : y`), []);
  assert.deepEqual(sinkWarnings('a.ts', `const token = ${cat('Math', '.random()')}.toString(36);`).map((w) => w.id), ['weak-crypto']);
  const d = tmp10('jsonc', { 'a.json': '{ "a": "x, }", // c\n "b": [1,2,], }' });
  assert.deepEqual(readJsonc(path.join(d, 'a.json')), { a: 'x, }', b: [1, 2] });
  if (process.platform !== 'win32') assert.equal(shQuote('a\\b'), "'a\\b'");
  assert.ok(!slug('echo ' + cat('ghp_', 'abcdefghijklmnopqrstuvwxyz0123456789')).includes('abcdefghij'));
  assert.equal(redact(redact('TOKEN=' + cat('ghp_', 'abcdefghijklmnopqrstuvwxyz0123456789')).text).count, 0, 'a redaction is not redacted again');
  assert.equal(parseStep('expect /([a-z/').kind, 'bad'); assert.equal(parseStep('expect /ok\\d+/').kind, 'ui');
  assert.ok(validate([{ id: 'F1', title: 't', steps: ['GET / -> 200'], passes: false, allowErrors: [{ pattern: '([', reason: 'known noise' }] }]).some((p) => p.level === 'error' && /not a valid regular expression/.test(p.msg)));
  assert.match(detectTestCmd(tmp10('mvn', { 'pom.xml': '<project/>' })), /mvn -B test/);
  assert.match(detectTestCmd(tmp10('net', { 'App.csproj': '<Project/>', 'App.sln': '' })), /dotnet test App\.sln/);
});
