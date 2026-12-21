// Regression tests for the 6.2 additions: shared evidence ledger, migration safety, API contract/fuzz, JS budget,
// token report, RTL lint, keyboard/RTL flow steps and preview verification.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KIT = path.join(SKILL, 'kit');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), `ultron62-${p}-`));
const write = (dir, files) => { for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), c); } return dir; };
const run = (tool, args, opts = {}) => spawnSync(process.execPath, [path.join(KIT, tool), ...args], { encoding: 'utf8', timeout: 300_000, ...opts });
const lastJson = (r) => JSON.parse(r.stdout.trim().split('\n').pop());
const git = (d, ...a) => spawnSync('git', a, { cwd: d, encoding: 'utf8' });
async function serve(code) {
  const child = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
  const port = await new Promise((r) => child.stdout.once('data', (b) => r(String(b).trim())));
  return { base: `http://127.0.0.1:${port}`, stop: () => child.kill() };
}

test('shared ledger: evidence signed with ULTRON_LEDGER_KEY survives a clone; no key, a wrong key or an edit turns it UNVERIFIED', () => {
  const d = write(tmp('ledger'), {
    'features.json': JSON.stringify({ features: [{ id: 'F1', title: 'health', steps: ['GET /api/health -> 200', 'expect json $.ok = true'], passes: false, evidence: null }] }),
    'package.json': JSON.stringify({ name: 'l', scripts: { start: 'node s.js', test: 'node --test' } }),
    's.js': "require('http').createServer((q,s)=>{s.setHeader('content-type','application/json');s.end('{\"ok\":true}')}).listen(process.env.PORT,'127.0.0.1')\n",
    't.test.js': "require('node:test')('x', () => {});\n",
  });
  git(d, 'init', '-q'); git(d, 'add', '-A'); git(d, '-c', 'user.email=a@b', '-c', 'user.name=u', 'commit', '-qm', 'init');
  const env = { ...process.env, ULTRON_LEDGER_KEY: crypto.randomBytes(32).toString('hex') };
  const done = run('feat.mjs', ['done', 'F1'], { cwd: d, env });
  assert.equal(done.status, 0, done.stdout + done.stderr);
  assert.ok(fs.existsSync(path.join(d, 'ultron-evidence.json')));
  git(d, 'add', '-A'); git(d, '-c', 'user.email=a@b', '-c', 'user.name=u', 'commit', '-qm', 'verified');
  const clone = path.join(tmp('clone'), 'c'); spawnSync('git', ['clone', '-q', d, clone]);
  const list = (e) => run('feat.mjs', ['list'], { cwd: clone, env: e }).stdout;
  assert.match(list(env), /1\/1 verified/);
  const noKey = { ...process.env }; delete noKey.ULTRON_LEDGER_KEY;
  assert.match(list(noKey), /0\/1 verified/);
  assert.match(list({ ...process.env, ULTRON_LEDGER_KEY: 'y'.repeat(40) }), /different key/);
  const f = path.join(clone, 'ultron-evidence.json'); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/"stepsHash": "/, '"stepsHash": "0'));
  assert.match(list(env), /signature mismatch/);
});

test('dbcheck: destructive SQL and Alembic changes FAIL, risky ones WARN, a reasoned ignore is honored, nothing to check is NOT_RUN', () => {
  const d = write(tmp('db'), {
    'prisma/schema.prisma': 'datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}\n',
    'prisma/migrations/1_change/migration.sql': '-- AlterTable\nALTER TABLE "User" DROP COLUMN "email";\nALTER TABLE "Order" RENAME COLUMN "a" TO "b";\nCREATE INDEX "i" ON "Order"("x");\n-- ultron-ignore destructive: emptied in 0041, backup taken\nDROP TABLE "Legacy";\n',
    'alembic/versions/a1.py': 'def upgrade():\n    op.drop_table("t")\n\ndef downgrade():\n    pass\n',
  });
  const r = run('dbcheck.mjs', [d, '--all', '--json']); const j = lastJson(r);
  assert.equal(r.status, 1); assert.equal(j.dialect, 'postgres');
  const by = (lvl, rule) => j.findings.filter((f) => f.level === lvl && f.rule === rule).length;
  assert.equal(by('FAIL', 'destructive'), 2, JSON.stringify(j.findings));
  assert.ok(by('WARN', 'rename') && by('WARN', 'index-lock') && by('WARN', 'no-rollback'));
  assert.ok(!j.findings.some((f) => /Legacy/.test(f.statement)), 'suppressed DROP TABLE must not be reported');
  assert.equal(run('dbcheck.mjs', [tmp('empty'), '--all']).status, 2);
});

test('api: contract mismatch, unhandled input and an auth bypass are FAIL; missing validation is WARN; no spec is NOT_RUN', async () => {
  const spec = { openapi: '3.0.3', info: { title: 't', version: '1' }, paths: {
    '/p': { get: { responses: { 200: { description: 'ok', content: { 'application/json': { schema: { type: 'array', items: { $ref: '#/components/schemas/P' } } } } } } } },
    '/o': { post: { requestBody: { content: { 'application/json': { schema: { type: 'object', required: ['phone'], properties: { phone: { type: 'string' }, qty: { type: 'integer', minimum: 1 } } } } } }, responses: { 201: { description: 'c' }, 400: { description: 'b' } } } },
    '/admin': { get: { security: [{ b: [] }], responses: { 200: { description: 'ok' }, 401: { description: 'no' } } } } },
    components: { schemas: { P: { type: 'object', required: ['price'], properties: { price: { type: 'integer' } } } }, securitySchemes: { b: { type: 'http', scheme: 'bearer' } } } };
  const d = write(tmp('api'), { 'openapi.json': JSON.stringify(spec) });
  const srv = await serve(`require('http').createServer(async (q,s)=>{let b='';for await(const c of q)b+=c;const j=(c,o)=>{s.writeHead(c,{'content-type':'application/json'});s.end(JSON.stringify(o))};
    if(q.url==='/p')return j(200,[{price:'12'}]); if(q.url==='/admin')return j(200,[]);
    if(q.url==='/o'){let o;try{o=JSON.parse(b)}catch{return j(500,{e:'boom'})} if(!o.phone)return j(500,{e:'boom'}); return j(201,{id:1})}
    j(404,{})}).listen(0,'127.0.0.1',function(){console.log(this.address().port)})`);
  try {
    const r = run('api.mjs', [d, '--base', srv.base, '--json']); const j = lastJson(r);
    assert.equal(r.status, 1);
    const has = (lvl, kind, re) => j.findings.some((f) => f.level === lvl && f.kind === kind && re.test(f.message + f.op));
    assert.ok(has('FAIL', 'contract', /price: expected integer/), JSON.stringify(j.findings));
    assert.ok(has('FAIL', 'auth', /without credentials/));
    assert.ok(has('FAIL', 'fuzz', /missing required/));
    assert.ok(has('FAIL', 'fuzz', /invalid JSON/));
    assert.ok(has('WARN', 'fuzz', /wrong types: accepted/));
    const ro = lastJson(run('api.mjs', [d, '--base', srv.base, '--json', '--read-only']));
    assert.ok(!ro.findings.some((f) => f.kind === 'fuzz'), 'read-only never sends mutations');
    assert.equal(run('api.mjs', [tmp('nospec'), '--base', srv.base]).status, 2);
  } finally { srv.stop(); }
});

test('bundle: measures gzip JS, NOT_RUN without baseline, PASS within budget, FAIL past growth', () => {
  const d = write(tmp('bundle'), { 'dist/assets/index-abc12345.js': 'x'.repeat(5000) + Math.random(), 'dist/assets/vendor-def67890.js': crypto.randomBytes(20000).toString('hex') });
  assert.equal(run('bundle.mjs', [d]).status, 2);
  assert.equal(run('bundle.mjs', [d, '--update']).status, 0);
  assert.equal(run('bundle.mjs', [d]).status, 0);
  fs.writeFileSync(path.join(d, 'dist/assets/extra-11112222.js'), crypto.randomBytes(30000).toString('hex'));
  const r = run('bundle.mjs', [d, '--json']); assert.equal(r.status, 1); assert.match(lastJson(r).verdict.detail, /grew/);
});

test('tokens: sums usage per session, attributes tool-result weight, detects ultron sessions', () => {
  const dir = path.join(tmp('tx'), 'p'); fs.mkdirSync(dir, { recursive: true });
  const lines = [
    { type: 'user', timestamp: '2026-12-01T10:00:00Z', message: { role: 'user', content: 'build it' } },
    { type: 'assistant', timestamp: '2026-12-01T10:00:05Z', message: { id: 'm1', content: [{ type: 'tool_use', id: 't1', name: 'Skill', input: { skill: 'ultron-max' } }, { type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'node .claude/ultron/gate.mjs' } }], usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 1000, cache_creation_input_tokens: 500 } } },
    { type: 'assistant', timestamp: '2026-12-01T10:00:05Z', message: { id: 'm1', content: [], usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 1000, cache_creation_input_tokens: 500 } } },
    { type: 'user', timestamp: '2026-12-01T10:05:00Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't2', content: 'z'.repeat(300) }] } },
  ];
  fs.writeFileSync(path.join(dir, 's1.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n'));
  const j = lastJson(run('tokens.mjs', ['--transcripts', dir, '--json']));
  const s = j.sessions[0];
  assert.equal(s.output, 20, 'a message logged twice is counted once');
  assert.equal(s.input + s.cacheRead + s.cacheWrite, 1600);
  assert.equal(s.ultron, true); assert.equal(s.results.Bash, 300); assert.equal(s.kit.gate, 1); assert.equal(s.minutes, 5);
});

test('rtl: lints physical styling only in RTL projects, honors rtl: variants and ignores', () => {
  const d = write(tmp('rtl'), { 'src/p.tsx': '<html lang="ar" dir="rtl"><div className="ml-4 text-left ms-2 rtl:ml-0" />\n{/* ultron-ignore rtl: brand */}\n<i className="mr-2" />\n<ChevronRight />\n</html>\n', 'src/a.css': '.x{margin-left:4px;text-align:right}\n[dir="ltr"] .y{margin-left:1px}\n' });
  const j = lastJson(run('rtl.mjs', [d, '--json']));
  const fixes = j.findings.map((f) => f.fix).join('\n');
  assert.equal(j.findings.length, 5, fixes);
  for (const s of ['margin-left → margin-inline-start', 'text-align: right → text-align: end', 'ml-4 → ms-4', 'text-left → text-start', 'directional icon']) assert.ok(fixes.includes(s), s);
  assert.equal(run('rtl.mjs', [write(tmp('ltr'), { 'a.css': '.x{margin-left:1px}' })]).status, 2);
});

test('flow steps: keyboard reachability, visible focus and RTL checks catch real problems', { skip: process.platform !== 'linux' && 'browser test runs on Linux' }, () => {
  const good = '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>t</title><style>button:focus-visible{outline:3px solid #06c}</style></head><body><main><h1>متجر</h1><button>اطلب</button></main></body></html>';
  const bad = '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>t</title><style>*:focus{outline:none} p{text-align:left}</style></head><body><main><p>نص عربي</p><div onclick="x()">اطلب</div><button>إلغاء</button></main></body></html>';
  const d = write(tmp('kb'), { 'package.json': JSON.stringify({ name: 'kb', scripts: { start: 'node s.js' } }), 's.js': `const g=${JSON.stringify(good)},b=${JSON.stringify(bad)};require('http').createServer((q,s)=>{s.setHeader('content-type','text/html; charset=utf-8');s.end(q.url.startsWith('/bad')?b:g)}).listen(process.env.PORT,'127.0.0.1')\n` });
  const steps = (s) => run('flow.mjs', [d, '--steps', s, '--json'], { cwd: d });
  const ok = steps('goto / ;; tab to "اطلب" ;; expect focus "اطلب" ;; expect focus visible ;; check rtl');
  const okj = lastJson(ok);
  if (okj.state === 'NOT_RUN') return; // no browser here
  assert.equal(okj.state, 'PASS', ok.stdout);
  assert.match(steps('goto /bad ;; tab to "اطلب"').stdout, /not reachable with Tab/);
  assert.match(steps('goto /bad ;; tab to "إلغاء" ;; expect focus visible').stdout, /no visible outline/);
  assert.match(steps('goto /bad ;; check rtl').stdout, /Arabic text forced left/);
});

test('preview: waits for the URL, reports protected previews as NOT_RUN, runs checks against the deployed URL', async () => {
  const prot = await serve("require('http').createServer((q,s)=>{s.statusCode=401;s.end('auth')}).listen(0,'127.0.0.1',function(){console.log(this.address().port)})");
  try { const r = run('preview.mjs', [prot.base, tmp('pv'), '--json']); assert.equal(r.status, 2); assert.match(lastJson(r).verdict.detail, /protected/); } finally { prot.stop(); }
  const r2 = run('preview.mjs', ['http://127.0.0.1:9', tmp('pv2'), '--wait', '1', '--json']);
  assert.equal(r2.status, 1); assert.match(lastJson(r2).verdict.detail, /did not come up/);
});

test('guard: the shared ledger key cannot be printed or set from Bash, and the ledger file cannot be written', () => {
  const d = tmp('guard');
  const decide = (command) => { const r = spawnSync(process.execPath, [path.join(KIT, 'hook.mjs'), 'pre-bash'], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command } }), encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: d } }); return (r.stdout.match(/"permissionDecision":"(\w+)"/) || [])[1] || 'allow'; };
  for (const c of ['echo $ULTRON_LEDGER_KEY', 'printenv ULTRON_LEDGER_KEY', 'node -e "console.log(process.env.ULTRON_LEDGER_KEY)"', 'sed -i s/a/b/ ultron-evidence.json']) assert.equal(decide(c), 'deny', c);
  assert.equal(decide('node .claude/ultron/feat.mjs list'), 'allow');
});
