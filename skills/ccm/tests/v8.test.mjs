// Regression tests for 8.0: the twelve new domains and their routes, domain probes (probe.mjs), and the token tools:
// read deduplication and syntax check in the hook, write-over-existing advice, tst.mjs (failed/affected/cache),
// sym.mjs (symbol reads), tokens.mjs --audit, and node:test output squeezing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadRoutes, route } from '../kit/_domains.mjs';
import { checkProbeFile, probeHits } from '../kit/_probes.mjs';
import { squeeze } from '../kit/_squeeze.mjs';
import { auditTranscript } from '../kit/_audit.mjs';

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KIT = path.join(SKILL, 'kit');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), `ultron8-${p}-`));
const write = (dir, files) => { for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), c); } return dir; };
const { NODE_TEST_CONTEXT, ...cleanEnv } = process.env;
const node = (args, opts = {}) => spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 180_000, env: cleanEnv, ...opts });
const hasGit = spawnSync('git', ['--version'], { encoding: 'utf8' }).status === 0;
const git = (cwd, ...a) => spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8' });
const routes = loadRoutes(SKILL);
const top = (text) => route({ text, root: null, routes, max: 3 }).picked.map((r) => r.id);
const hook = (mode, input, env = {}) => {
  const r = node([path.join(KIT, 'hook.mjs'), mode, '--plugin'], { input: JSON.stringify(input), env: { ...cleanEnv, CLAUDE_PROJECT_DIR: input.cwd, CLAUDE_PLUGIN_DATA: path.join(input.cwd, '..', path.basename(input.cwd) + '-data'), ...env } });
  let out = null; try { out = r.stdout.trim() ? JSON.parse(r.stdout) : null; } catch {}
  return { code: r.status, out, raw: r.stdout, err: r.stderr };
};

const NEW8 = ['robotics-ros', 'electronics-pcb', 'industrial-automation', 'cad-3d-printing', 'fpga-hdl', 'computer-vision',
  'search-retrieval', 'geospatial-maps', 'privacy-compliance', 'messaging-notifications', 'distributed-messaging', 'serverless-edge'];

test('8.0 domains: 50 routed modules, every one with a probes.json that passes its own examples', () => {
  const ids = Object.keys(routes.domains);
  assert.ok(ids.length >= 50, String(ids.length));
  for (const id of NEW8) assert.ok(ids.includes(id), id);
  let n = 0;
  for (const id of ids) {
    const o = JSON.parse(fs.readFileSync(path.join(SKILL, 'knowledge/domains', id, 'probes.json'), 'utf8'));
    assert.deepEqual(checkProbeFile(o, id), [], id);
    assert.ok(o.probes.length >= 5, `${id}: ${o.probes.length} probes`);
    n += o.probes.length;
  }
  assert.ok(n >= 400, `${n} probes`);
});

test('8.0 routing: the new domains win their own tasks in English and Arabic', () => {
  const cases = [
    ['add a transactional outbox with RabbitMQ consumers', 'distributed-messaging'], ['PID motor control on a ROS 2 robot', 'robotics-ros'],
    ['review my KiCad schematic power regulator', 'electronics-pcb'], ['Modbus TCP PLC SCADA', 'industrial-automation'],
    ['OpenSCAD enclosure for 3D printing', 'cad-3d-printing'], ['Verilog FIFO clock domain crossing', 'fpga-hdl'],
    ['YOLO object detection on camera', 'computer-vision'], ['hybrid search with pgvector and BM25', 'search-retrieval'],
    ['PostGIS nearest stores map', 'geospatial-maps'], ['GDPR data retention and consent', 'privacy-compliance'],
    ['send password reset emails with DKIM', 'messaging-notifications'], ['deploy a Cloudflare Worker with D1', 'serverless-edge'],
    ['خريطة المحلات القريبة', 'geospatial-maps'], ['إرسال إشعارات للهاتف', 'messaging-notifications'],
    ['قانون حماية المعطيات الشخصية 18-07', 'privacy-compliance'], ['طباعة ثلاثية الأبعاد علبة للدارة', 'cad-3d-printing'],
    ['بحث نصي عربي في المنتجات', 'search-retrieval'], ['add search to my app', 'search-retrieval'],
  ];
  for (const [t, want] of cases) assert.ok(top(t).includes(want), `${t} -> ${top(t)}`);
});

test('probe.mjs: finds a planted lead with file:line, stays silent on the fixed code, --changed scopes to the diff', () => {
  const d = write(tmp('probe'), {
    'package.json': JSON.stringify({ name: 'shop', dependencies: { stripe: '^20.0.0', express: '^5.0.0' } }),
    'src/server.ts': "import express from 'express';\nconst app = express();\napp.use(express.json());\napp.post('/webhook', (req, res) => { stripe.webhooks.constructEvent(req.body, sig, secret); });\n",
    'src/ok.ts': "app.post('/webhook', express.raw({ type: 'application/json' }), (req, res) => { stripe.webhooks.constructEvent(req.body, sig, secret); });\n",
  });
  const r = node([path.join(KIT, 'probe.mjs'), d, '--domain', 'payments-commerce', '--json']);
  const j = JSON.parse(r.stdout);
  const f = j.findings.filter((x) => x.id === 'webhook-json-before-verify');
  assert.equal(f.length, 1); assert.equal(f[0].file, 'src/server.ts'); assert.deepEqual(f[0].lines, [3]);
  assert.ok(!j.findings.some((x) => x.file === 'src/ok.ts'));
  assert.equal(node([path.join(KIT, 'probe.mjs'), d, '--domain', 'payments-commerce', '--strict']).status, 1);
  if (hasGit) {
    git(d, 'init', '-q'); git(d, 'add', '-A'); git(d, 'commit', '-qm', 'i');
    fs.appendFileSync(path.join(d, 'src/ok.ts'), '// touched\n');
    const c = JSON.parse(node([path.join(KIT, 'probe.mjs'), d, '--domain', 'payments-commerce', '--changed', '--json']).stdout);
    assert.equal(c.findings.length, 0, 'the old lead in an unchanged file is out of scope with --changed');
  }
  assert.equal(node([path.join(KIT, 'probe.mjs'), '--selftest']).status, 0);
});

test('probe engine: when matches path or content, unless silences, test files are skipped by default', () => {
  const p = { id: 'x-probe', severity: 'low', files: '\\.ts$', when: 'webhook', match: 'req\\.body', unless: 'verify\\(' };
  assert.deepEqual(probeHits(p, 'api/webhook.ts', 'const a = req.body;'), [1]);
  assert.deepEqual(probeHits(p, 'api/x.ts', 'const a = req.body;'), []);
  assert.deepEqual(probeHits(p, 'api/webhook.ts', 'verify(x);\nconst a = req.body;'), []);
  assert.deepEqual(probeHits(p, 'api/webhook.test.ts', 'const a = req.body;'), []);
  assert.ok(checkProbeFile({ domain: 'd', probes: [{ ...p, id: 'bad', match: '(a+)+', message: 'mmmmmmmmmmmm', fix: 'ffffffffffff', examples: { path: 'webhook.ts', bad: 'aa', good: 'b' } }] }, 'd').some((e) => /nested quantifier/.test(e)));
});

test('read dedup: a repeat of an unchanged range gets a note once, the same Read again goes through, edits and compaction reset it', () => {
  const d = write(tmp('dedup'), { 'a.txt': Array.from({ length: 300 }, (_, i) => `line ${i}`).join('\n') });
  const R = { session_id: 's1', cwd: d, tool_name: 'Read', tool_input: { file_path: path.join(d, 'a.txt') } };
  assert.equal(hook('pre-file', R).out, null); hook('post-read', R);
  const dup = hook('pre-file', R);
  assert.equal(dup.out.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(dup.out.hookSpecificOutput.permissionDecisionReason, /unchanged since you read it/);
  assert.equal(hook('pre-file', R).out, null, 'escape hatch: the same Read again goes through');
  hook('post-read', R);
  const inner = { ...R, tool_input: { ...R.tool_input, offset: 10, limit: 20 } };
  assert.equal(hook('pre-file', inner).out.hookSpecificOutput.permissionDecision, 'deny', 'a range inside a whole read is a repeat');
  fs.appendFileSync(path.join(d, 'a.txt'), '\nchanged');
  assert.equal(hook('pre-file', inner).out, null, 'changed content is read again');
  hook('post-read', R); hook('pre-compact', { session_id: 's1', cwd: d });
  assert.equal(hook('pre-file', R).out, null, 'after compaction nothing is assumed to be in context');
  const other = { ...R, agent_id: 'sub-1' };
  hook('post-read', R);
  assert.equal(hook('pre-file', other).out, null, 'a subagent has its own context');
});

test('post-edit syntax check: broken JS, JSON and Python are reported at once; valid files stay quiet', () => {
  const d = write(tmp('syntax'), { 'bad.mjs': 'const x = ;\n', 'bad.json': '{"a":1,}', 'bad.py': 'def f(:\n  pass\n', 'ok.mjs': 'export const x = 1;\n', 'tsconfig.json': '{ // comments allowed\n}' });
  for (const f of ['bad.mjs', 'bad.json', 'bad.py']) {
    const r = hook('post-edit', { session_id: 's', cwd: d, tool_name: 'Write', tool_input: { file_path: path.join(d, f), content: 'x' } });
    assert.match(r.out.hookSpecificOutput.additionalContext, /no longer parses/, f);
  }
  for (const f of ['ok.mjs', 'tsconfig.json']) assert.equal(hook('post-edit', { session_id: 's', cwd: d, tool_name: 'Write', tool_input: { file_path: path.join(d, f), content: 'x' } }).out, null, f);
});

test('write advice: a Write that re-sends a mostly unchanged long file gets one Edit hint per file', () => {
  const body = Array.from({ length: 220 }, (_, i) => `export const v${i} = ${i};`).join('\n');
  const d = write(tmp('write'), { 'big.mjs': body });
  const W = { session_id: 's', cwd: d, tool_name: 'Write', tool_input: { file_path: path.join(d, 'big.mjs'), content: body.replace('v3 = 3', 'v3 = 4') } };
  assert.match(hook('pre-file', W).out.hookSpecificOutput.additionalContext, /use Edit or MultiEdit/);
  assert.equal(hook('pre-file', W).out, null, 'once per file');
  const fresh = { ...W, tool_input: { file_path: path.join(d, 'new.mjs'), content: body } };
  assert.equal(hook('pre-file', fresh).out, null, 'new files are written whole');
});

test('tst.mjs: records failures, --failed reruns only them, an unchanged tree answers from cache, a pass clears the record', { skip: !hasGit }, () => {
  const d = write(tmp('tst'), {
    'package.json': JSON.stringify({ name: 't', scripts: { test: 'node --test' } }), '.gitignore': '.ultron/\n',
    'm.mjs': 'export const f = (x) => x + 1;\nexport const g = (x) => x * 2 + 1;\n',
    'test/a.test.mjs': "import test from 'node:test'; import assert from 'node:assert'; import { f, g } from '../m.mjs';\nfor (let i = 0; i < 20; i++) test('f case ' + i, () => assert.equal(f(i), i + 1));\ntest('g doubles', () => assert.equal(g(3), 6));\n",
  });
  git(d, 'init', '-q'); git(d, 'add', '-A'); git(d, 'commit', '-qm', 'i');
  const T = (...a) => node([path.join(KIT, 'tst.mjs'), ...a, '--json'], { cwd: d });
  const full = JSON.parse(T().stdout);
  assert.equal(full.verdict.state, 'FAIL'); assert.ok(full.failing.includes('g doubles'), JSON.stringify(full.failing));
  const fl = JSON.parse(T('--failed').stdout);
  assert.equal(fl.verdict.state, 'FAIL'); assert.match(fl.cmd, /test-name-pattern/);
  const again = JSON.parse(T('--failed').stdout);
  assert.equal(again.cached, true);
  fs.writeFileSync(path.join(d, 'm.mjs'), 'export const f = (x) => x + 1;\nexport const g = (x) => x * 2;\n');
  assert.equal(JSON.parse(T('--failed').stdout).verdict.state, 'PASS');
  assert.ok(!fs.existsSync(path.join(d, '.ultron', 'last-failed.json')));
  assert.equal(JSON.parse(T('--affected').stdout).verdict.state, 'PASS');
});

test('sym.mjs: reads one function, finds its definition and its uses', () => {
  const d = write(tmp('sym'), {
    'a.mjs': "export function alpha(x) {\n  if (x) {\n    return 1;\n  }\n  return 2;\n}\n\nexport function beta() {\n  return alpha(1);\n}\n",
    'b.py': 'class Box:\n    def size(self):\n        return 3\n\n    def other(self):\n        return self.size()\n\ndef top():\n    return Box().size()\n',
  });
  const r = node([path.join(KIT, 'sym.mjs'), 'read', path.join(d, 'a.mjs'), 'alpha']);
  assert.equal(r.status, 0); assert.match(r.stdout, /:1-6\n/); assert.doesNotMatch(r.stdout, /beta/);
  const p = node([path.join(KIT, 'sym.mjs'), 'read', path.join(d, 'b.py'), 'size']);
  assert.match(p.stdout, /return 3/); assert.doesNotMatch(p.stdout, /def other/);
  assert.match(node([path.join(KIT, 'sym.mjs'), 'def', 'beta', d]).stdout, /a\.mjs:8/);
  const refs = node([path.join(KIT, 'sym.mjs'), 'refs', 'alpha', d]).stdout;
  assert.match(refs, /2 uses in 1 files/);
  assert.equal(node([path.join(KIT, 'sym.mjs'), 'read', path.join(d, 'a.mjs'), 'gamma']).status, 1);
});

test('tokens --audit: counts re-reads, rewrites, reruns and cache misses from a transcript', () => {
  const d = tmp('audit'); const f = path.join(d, 's.jsonl');
  const A = (id, name, input, usage) => JSON.stringify({ type: 'assistant', message: { id: 'm' + id, usage, content: [{ type: 'tool_use', id: 't' + id, name, input }] } });
  const U = (id, text) => JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't' + id, content: text }] } });
  const u = (cw) => ({ input_tokens: 10, cache_read_input_tokens: 1000, cache_creation_input_tokens: cw, output_tokens: 50 });
  const lines = [
    A(1, 'Read', { file_path: '/p/a.ts' }, u(30000)), U(1, 'x'.repeat(5000)),
    A(2, 'Read', { file_path: '/p/a.ts' }, u(100)), U(2, 'x'.repeat(5000)),
    A(3, 'Write', { file_path: '/p/a.ts', content: 'y'.repeat(4000) }, u(100)), U(3, 'ok'),
    A(4, 'Read', { file_path: '/p/a.ts' }, u(100)), U(4, 'y'.repeat(4000)),
    A(5, 'Bash', { command: 'npm test' }, u(25000)), U(5, 'z'.repeat(3000)),
    A(6, 'Bash', { command: 'npm test' }, u(100)), U(6, 'z'.repeat(3000)),
  ];
  fs.writeFileSync(f, lines.join('\n'));
  const a = auditTranscript(f);
  assert.equal(a.reread.n, 1); assert.equal(a.reread.chars, 5000);
  assert.equal(a.rewrite.n, 1); assert.equal(a.rerun.n, 1); assert.equal(a.cacheMiss.n, 1);
  const cli = node([path.join(KIT, 'tokens.mjs'), '--audit', '--transcripts', d]);
  assert.match(cli.stdout, /reread\s+1/);
});

test('squeeze: node:test TAP output keeps the failing test, its assertion and location, and drops the passing noise', () => {
  const raw = ['TAP version 13', ...Array.from({ length: 50 }, (_, i) => `# Subtest: ok ${i}\nok ${i + 1} - ok ${i}\n  ---\n  duration_ms: 0.1\n  ...`),
    '# Subtest: g doubles', 'not ok 51 - g doubles', '  ---', "  location: '/x/test/a.test.mjs:3:1'", "  error: '7 == 6'", '  expected: 6', '  actual: 7', "  operator: 'strictEqual'", '  ...',
    '1..51', '# tests 51', '# pass 50', '# fail 1'].join('\n');
  const s = squeeze(raw, { cmd: 'node --test', cwd: '/x' }).text;
  assert.match(s, /tests: tests 51 · pass 50 · fail 1/); assert.match(s, /✗ g doubles/); assert.match(s, /7 == 6/); assert.match(s, /test\/a\.test\.mjs:3/);
  assert.ok(s.length < raw.length / 5, `${s.length} vs ${raw.length}`);
});
