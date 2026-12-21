import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { startStaticServer } from '../scripts/lib/static-server.mjs';

const packageRoot = resolve(import.meta.dirname, '..');
const run = (...args) => spawnSync(process.execPath, args, { cwd: packageRoot, encoding: 'utf8' });

test('static server serves the selected document and same-root assets', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ud-static-'));
  let server;
  try {
    await mkdir(join(root, 'assets'));
    await writeFile(join(root, 'index.html'), '<!doctype html><title>Fixture</title>');
    await writeFile(join(root, 'assets', 'app.css'), 'body{color:#123}');
    server = await startStaticServer(join(root, 'index.html'));
    const html = await fetch(server.url);
    assert.equal(html.status, 200);
    assert.match(await html.text(), /Fixture/);
    const asset = await fetch(new URL('/assets/app.css', server.url));
    assert.equal(asset.status, 200);
    assert.match(asset.headers.get('content-type'), /text\/css/);
    assert.match(await asset.text(), /color/);
  } finally {
    await server?.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('static server rejects traversal and symlinks outside its root', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'ud-traversal-'));
  let server;
  try {
    const root = join(parent, 'site');
    await mkdir(root);
    await writeFile(join(root, 'index.html'), '<h1>Safe</h1>');
    await writeFile(join(parent, 'secret.txt'), 'not for serving');
    await symlink(join(parent, 'secret.txt'), join(root, 'leak.txt'));
    server = await startStaticServer(join(root, 'index.html'));
    const traversal = await fetch(new URL('/%2e%2e%2fsecret.txt', server.url));
    assert.ok([403, 404].includes(traversal.status));
    const symlinkResponse = await fetch(new URL('/leak.txt', server.url));
    assert.equal(symlinkResponse.status, 403);
    assert.doesNotMatch(await symlinkResponse.text(), /not for serving/);
  } finally {
    await server?.close();
    await rm(parent, { recursive: true, force: true });
  }
});

test('static server rejects unsupported HTTP methods', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ud-method-'));
  let server;
  try {
    await writeFile(join(root, 'index.html'), '<p>ok</p>');
    server = await startStaticServer(join(root, 'index.html'));
    const response = await fetch(server.url, { method: 'POST' });
    assert.equal(response.status, 405);
    assert.equal(response.headers.get('allow'), 'GET, HEAD');
  } finally {
    await server?.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('flow sample validates without browser dependencies', () => {
  const result = run('scripts/ud-flows.mjs', 'testing/fixtures/flows.sample.json', '--validate-only');
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /CONFIG VALID/);
});

test('flow runner blocks remote hosts unless explicitly allowed', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ud-flow-remote-'));
  try {
    const config = { baseUrl: 'https://example.com', flows: [{ name: 'Remote', steps: [{ action: 'expectVisible', selector: 'h1' }] }] };
    const file = join(root, 'remote.json');
    await writeFile(file, JSON.stringify(config));
    const result = run('scripts/ud-flows.mjs', file, '--validate-only');
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Remote host blocked/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('flow runner rejects cross-origin goto steps', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ud-flow-origin-'));
  try {
    const config = { baseUrl: 'http://127.0.0.1:4173', flows: [{ name: 'Cross origin', steps: [{ action: 'goto', path: 'https://example.com' }] }] };
    const file = join(root, 'cross-origin.json');
    await writeFile(file, JSON.stringify(config));
    const result = run('scripts/ud-flows.mjs', file, '--validate-only');
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /navigation must stay on the baseUrl origin/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('flow runner accepts semantic locator contracts', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ud-flow-target-'));
  try {
    const config = { baseUrl: 'http://127.0.0.1:4173', flows: [{ name: 'Semantic locator', steps: [{ action: 'click', target: { by: 'role', role: 'button', name: 'Continue' } }] }] };
    const file = join(root, 'semantic.json');
    await writeFile(file, JSON.stringify(config));
    const result = run('scripts/ud-flows.mjs', file, '--validate-only');
    assert.equal(result.status, 0, result.stderr || result.stdout);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('browser tools require explicit opt-in for remote hosts', () => {
  const check = run('scripts/ud-check.mjs', 'https://example.com');
  assert.equal(check.status, 2);
  assert.match(check.stderr, /Remote host blocked by default/);
  const axe = run('scripts/ud-axe.mjs', 'https://example.com');
  assert.equal(axe.status, 2);
  assert.match(axe.stderr, /remote host blocked by default/);
});

test('flow runner rejects unsupported locator and malformed viewport options', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ud-flow-invalid-'));
  try {
    const config = {
      baseUrl: 'http://127.0.0.1:4173',
      flows: [{ name: 'Invalid target', viewport: { width: 200, height: 400 }, steps: [{ action: 'click', target: { by: 'xpath', value: '//button' } }] }],
    };
    const file = join(root, 'invalid.json');
    await writeFile(file, JSON.stringify(config));
    const result = run('scripts/ud-flows.mjs', file, '--validate-only');
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /viewport|target.by/);
  } finally { await rm(root, { recursive: true, force: true }); }
});


test('package validator passes structure, local links, JSON, and syntax checks', () => {
  const result = run('scripts/ud-validate.mjs');
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /PASS — required structure/);
});
