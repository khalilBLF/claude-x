import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ultron-context-'));
const run = (script, args, cwd = tmp) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', script), ...args], { cwd, encoding: 'utf8', timeout: 20000 });

test('context-pack returns bounded lexical excerpts and metadata', () => {
  fs.mkdirSync(path.join(tmp, 'src'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'src', 'auth.ts'), 'export function authorizeUser(user, resource) {\n  return user.id === resource.ownerId;\n}\n');
  fs.writeFileSync(path.join(tmp, 'src', 'noise.ts'), 'const unrelated = 1;\n');
  const result = run('context-pack.mjs', ['--query', 'authorizeUser ownerId', '--max-tokens', '1200']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /src\/auth\.ts/);
  assert.match(result.stdout, /authorizeUser/);
  assert.doesNotMatch(result.stdout, /unrelated/);
  assert.match(result.stdout, /not a model tokenizer/);
});

test('context-pack skips credential files and redacts recognizable secrets', () => {
  fs.writeFileSync(path.join(tmp, '.env'), 'API_KEY=example-secret-value-123456789\n');
  fs.writeFileSync(path.join(tmp, 'safe.md'), 'Documented token sk-\x61nt-ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789\n');
  const result = run('context-pack.mjs', ['--files', 'safe.md,.env', '--max-tokens', '1200']);
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout, /example-secret-value|sk-\x61nt-ABCDEFGHIJKLMNOPQRSTUVWXYZ/);
  assert.match(result.stdout, /REDACTED/);
  assert.match(result.stdout, /sensitive 1/);
});

test('context-pack rejects traversal and symlinked parent directories', t => {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'ultron-outside-'));
  fs.writeFileSync(path.join(outside, 'secret.md'), 'outside-secret-content');
  try { fs.symlinkSync(outside, path.join(tmp, 'linked'), 'dir'); }
  catch { t.skip('directory symlinks are unavailable in this environment'); return; }
  const traversal = run('context-pack.mjs', ['--files', '../outside.txt']);
  assert.equal(traversal.status, 1);
  assert.match(traversal.stderr, /escapes repository root/);
  const symlink = run('context-pack.mjs', ['--files', 'linked/secret.md']);
  assert.equal(symlink.status, 1);
  assert.match(symlink.stderr, /Symlink path rejected/);
  assert.doesNotMatch(symlink.stdout, /outside-secret-content/);
});

test('context-pack line selection emits only the requested range', () => {
  fs.writeFileSync(path.join(tmp, 'range.txt'), 'one\ntwo\nthree\nfour\nfive\n');
  const result = run('context-pack.mjs', ['--files', 'range.txt', '--lines', '2-3', '--max-tokens', '1200']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /2: two/);
  assert.match(result.stdout, /3: three/);
  assert.doesNotMatch(result.stdout, /1: one|4: four|5: five/);
});

test('context-pack skips lockfiles unless explicitly requested', () => {
  fs.writeFileSync(path.join(tmp, 'package-lock.json'), '{"name":"lockfile-marker"}');
  const skipped = run('context-pack.mjs', ['--files', 'package-lock.json', '--max-tokens', '1200']);
  assert.equal(skipped.status, 0, skipped.stderr);
  assert.doesNotMatch(skipped.stdout, /lockfile-marker/);
  assert.match(skipped.stdout, /lockfiles skipped 1/);
  const included = run('context-pack.mjs', ['--files', 'package-lock.json', '--include-lockfiles', '--max-tokens', '1200']);
  assert.equal(included.status, 0, included.stderr);
  assert.match(included.stdout, /lockfile-marker/);
});

test('context-pack enforces a hard output-character cap', () => {
  fs.writeFileSync(path.join(tmp, 'large.md'), `${'relevantToken '.repeat(300)}\n`);
  const result = run('context-pack.mjs', ['--query', 'relevantToken', '--max-tokens', '3000', '--max-chars', '1200']);
  assert.equal(result.status, 0, result.stderr);
  const summary = result.stdout.match(/Context pack: ~\d+\/\d+ estimated tokens; (\d+)\/(\d+) UTF-16 code units/);
  assert.ok(summary, result.stdout.slice(-300));
  assert.ok(Number(summary[1]) <= 1200);
});

test('context-audit reports staged context footprint without dumping file contents', () => {
  const auditDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ultron-audit-'));
  fs.mkdirSync(path.join(auditDir, 'knowledge'), { recursive: true });
  fs.mkdirSync(path.join(auditDir, 'design'), { recursive: true });
  fs.writeFileSync(path.join(auditDir, 'SKILL.md'), '---\nname: test\ndescription: small metadata\n---\n# Short skill\n');
  fs.writeFileSync(path.join(auditDir, 'design', 'DESIGN.md'), '# Design router\n');
  fs.writeFileSync(path.join(auditDir, 'knowledge', 'guide.md'), 'secret body should not appear in audit output');
  const result = run('context-audit.mjs', ['--json', '--root', auditDir]);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.contextStages.skillActivation.rootSkillBytes, fs.statSync(path.join(auditDir, 'SKILL.md')).size);
  assert.equal(report.contextStages.interfaceTaskAdditionalRouter.designSkillBytes, fs.statSync(path.join(auditDir, 'design', 'DESIGN.md')).size);
  assert.ok(report.contextStages.deferredMaterial.bytes > 0);
  assert.doesNotMatch(result.stdout, /secret body/);
  assert.match(report.notes.join(' '), /not the context loaded/);
});


test('context-pack rejects queries containing only stop words', () => {
  const result = run('context-pack.mjs', ['--query', 'please fix the code'], tmp);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /no searchable terms/);
});
