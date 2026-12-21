import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { auditHtmlSource, viewportZoom } from '../scripts/lib/static-html.mjs';
import { isLoopbackHost } from '../scripts/lib/browser.mjs';
import { SLOP_TERMS, colorStops, isVioletGradient } from '../scripts/lib/generic-tells.mjs';
import { startStaticServer } from '../scripts/lib/static-server.mjs';

const packageRoot = resolve(import.meta.dirname, '..');
const run = (...args) => spawnSync(process.execPath, args, { cwd: packageRoot, encoding: 'utf8' });

test('loopback policy accepts only addresses that stay on this machine', () => {
  for (const host of ['localhost', 'app.localhost', '127.0.0.1', '127.8.9.10', '[::1]', '::1']) assert.equal(isLoopbackHost(host), true, host);
  for (const host of ['0.0.0.0', '10.0.0.1', '192.168.1.2', 'example.com', 'localhost.example.com', '127.0.0.1.nip.io', '[::]', '']) assert.equal(isLoopbackHost(host), false, host);
  assert.equal(isLoopbackHost(new URL('http://[::1]:3000/').hostname), true, 'WHATWG keeps IPv6 brackets in hostname');
});

test('viewport zoom: user-scalable=no or maximum-scale below 2 blocks SC 1.4.4', () => {
  assert.equal(viewportZoom('width=device-width, initial-scale=1').zoomDisabled, false);
  assert.equal(viewportZoom('width=device-width, maximum-scale=1').zoomDisabled, true);
  assert.equal(viewportZoom('width=device-width, maximum-scale=1.5').zoomDisabled, true);
  assert.equal(viewportZoom('width=device-width, maximum-scale=2').zoomDisabled, false);
  assert.equal(viewportZoom('width=device-width,user-scalable=no').zoomDisabled, true);
  assert.equal(viewportZoom('width=device-width, maximum-scale=10').zoomDisabled, false);
});

test('markup-only audit finds the deterministic defects and nothing on the clean fixture', async () => {
  const clean = auditHtmlSource(await readFile(join(packageRoot, 'testing/fixtures/smoke.html'), 'utf8'), SLOP_TERMS);
  assert.deepEqual([clean.FAIL, clean.WARN], [[], []]);
  const bad = auditHtmlSource(`<!doctype html><html lang="ar"><head><meta name="viewport" content="width=device-width, maximum-scale=1"></head>
    <body><h1>Unlock the future</h1><h3>x</h3><img src="a.png"><img src="b.png" alt="" width="1" height="1">
    <button><svg><path d="M0"/></svg></button><button aria-label="Close"><svg></svg></button><button><span class="sr-only">Menu</span></button>
    <a href="/x"><img src="i.png" alt=""></a><a href="/y"><svg role="img"><title>Home</title></svg></a></body></html>`, SLOP_TERMS);
  const fails = bad.FAIL.join('\n');
  assert.match(fails, /charset/);
  assert.match(fails, /document title/, 'an <svg><title> in the body is not a document title');
  assert.match(fails, /200 % zoom/);
  assert.match(fails, /no alt attribute: a\.png/);
  assert.doesNotMatch(fails, /b\.png/, 'alt="" is a valid decorative image');
  assert.equal(bad.FAIL.filter(line => line.startsWith('Button has no accessible name')).length, 1, 'aria-label and visually hidden text both name a button');
  assert.equal(bad.FAIL.filter(line => line.startsWith('Link has no accessible name')).length, 1, 'svg <title> names a link; an empty-alt image does not');
  assert.match(bad.WARN.join('\n'), /dir="rtl"/);
  assert.match(bad.WARN.join('\n'), /skips from h1 to h3/);
  assert.match(bad.WARN.join('\n'), /unlock the/);
});

test('ud-check never fakes a browser result: NOT_RUN exits 3 with a report, bad input exits 2', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ud-check-'));
  try {
    const reportFile = join(dir, 'report.json');
    const result = run('scripts/ud-check.mjs', 'testing/fixtures/smoke.html', '--widths', '390', '--no-full', '--out', join(dir, 'shots'), '--report', reportFile);
    assert.ok([0, 1, 3].includes(result.status), result.stderr || result.stdout);
    const report = JSON.parse(await readFile(reportFile, 'utf8'));
    if (result.status === 3) {
      assert.match(result.stdout.trim().split('\n').pop(), /^UD-CHECK: NOT_RUN — /, 'kit/smoke.mjs shows the last line');
      assert.equal(report.summary.status, 'NOT_RUN');
      assert.equal(report.summary.static.fail, 0);
    } else assert.match(report.summary.status, /PASS_WITH_REVIEW|FAIL/);
    const missing = run('scripts/ud-check.mjs', join(dir, 'missing.html'));
    assert.equal(missing.status, 2);
    assert.match(missing.stderr, /file not found/);
    const axeMissing = run('scripts/ud-axe.mjs', join(dir, 'missing.html'));
    assert.equal(axeMissing.status, 2);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('static server serves index.html for directory paths', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ud-index-'));
  let server;
  try {
    await mkdir(join(root, 'about'));
    await writeFile(join(root, 'index.html'), '<p>home</p>');
    await writeFile(join(root, 'about', 'index.html'), '<p>about page</p>');
    server = await startStaticServer(join(root, 'index.html'));
    const response = await fetch(new URL('/about/', server.url));
    assert.equal(response.status, 200);
    assert.match(await response.text(), /about page/);
  } finally {
    await server?.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('computed color() gradients are classified like rgb ones', () => {
  assert.equal(colorStops('color(srgb 0.388 0.4 0.945)').length, 1);
  assert.equal(isVioletGradient('linear-gradient(color(display-p3 0.39 0.4 0.94), color(srgb 0.66 0.33 0.97))'), true);
  assert.equal(isVioletGradient('linear-gradient(color(srgb 0.23 0.51 0.96), color(srgb 0.06 0.73 0.5))'), false);
});
