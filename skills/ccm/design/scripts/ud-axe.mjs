#!/usr/bin/env node
/** Optional axe-core accessibility scan across selected viewport widths. */
import { resolve, dirname } from 'node:path';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { exitNotRun, isLoopbackHost, launchChromium, loadChromium } from './lib/browser.mjs';
import { requireFirst } from './lib/resolve-module.mjs';
import { startStaticServer } from './lib/static-server.mjs';

const args = process.argv.slice(2);
const HELP = `
Ultimate Design — axe-core accessibility scan

Usage:
  node ud-axe.mjs <file.html | http(s)://url> [options]

Options:
  --standard <tags>  Axe tag set (default: wcag2a,wcag2aa,wcag21a,wcag21aa,wcag22aa)
  --widths <list>    CSS widths (default: 1365,390)
  --wait-for <css>   Wait for a route-specific element before scanning
  --timeout <ms>     Navigation/selector timeout, 3,000–120,000 (default: 15,000)
  --report <file>    Write a JSON report
  --allow-remote     Permit an explicitly approved non-loopback test host
  --help             Show this help

Install in the consuming project:
  npm install -D playwright axe-core
  npx playwright install chromium

Run against local development/staging pages you control. Remote hosts are blocked
by default. Automated results are not WCAG certification and require review.
Exit codes: 0 no violation, 1 violations or runtime error, 2 bad input, 3 NOT_RUN (dependency missing).
`;
const value = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : fallback;
};
const fail = (message, code = 2) => { console.error(message); process.exit(code); };
if (args.includes('--help') || args.includes('-h')) { console.log(HELP); process.exit(0); }
const valueOptions = new Set(['standard', 'widths', 'wait-for', 'timeout', 'report']);
const target = args.find((arg, index) => !arg.startsWith('--') && !(index > 0 && valueOptions.has(args[index - 1].slice(2))));
if (!target) fail(HELP);

let targetUrl = null;
if (/^[a-z][a-z0-9+.-]*:\/\//i.test(target)) {
  try {
    targetUrl = new URL(target);
    if (!['http:', 'https:'].includes(targetUrl.protocol)) throw new Error('Only http(s) URLs or local HTML files are supported.');
    if (targetUrl.username || targetUrl.password) throw new Error('Credentials are not allowed in the target URL.');
    if (targetUrl.hash) throw new Error('Remove the URL fragment; use --wait-for for route readiness.');
  } catch (error) { fail(`UD-AXE: INPUT — ${error.message}`); }
  if (!args.includes('--allow-remote') && !isLoopbackHost(targetUrl.hostname)) {
    fail('UD-AXE: SAFETY — remote host blocked by default. Use a local test server or pass --allow-remote for an approved non-production test environment.');
  }
} else {
  try { if (!(await stat(resolve(target))).isFile()) throw new Error('not a file'); }
  catch { fail(`UD-AXE: INPUT — not a readable HTML file: ${resolve(target)}`); }
}
const timeout = Math.min(120000, Math.max(3000, Number(value('timeout', '15000')) || 15000));
const widths = [...new Set(value('widths', '1365,390').split(',').map(item => Number(item.trim())).filter(item => Number.isInteger(item) && item >= 240 && item <= 3840))];
if (!widths.length) fail('UD-AXE: INPUT — provide at least one integer viewport width between 240 and 3840.');
const tags = value('standard', 'wcag2a,wcag2aa,wcag21a,wcag21aa,wcag22aa').split(',').map(item => item.trim()).filter(Boolean);
if (!tags.length) fail('UD-AXE: INPUT — at least one axe tag is required.');

const loaded = loadChromium();
if (!loaded.chromium) exitNotRun('UD-AXE', loaded.why);
const axe = requireFirst(['axe-core']);
if (!axe?.source) exitNotRun('UD-AXE', 'axe-core is not installed (npm install -D axe-core in the project)');
const launched = await launchChromium(loaded.chromium);
if (!launched.browser) exitNotRun('UD-AXE', launched.why);
let localServer = null;
if (!targetUrl) {
  try { localServer = await startStaticServer(target); targetUrl = new URL(localServer.url); }
  catch (error) { await launched.browser.close().catch(() => {}); fail(`UD-AXE: INPUT — ${error.message}`); }
}

const report = {
  target: targetUrl.toString(), checkedAt: new Date().toISOString(), axeVersion: axe.version ?? 'unknown', tags, widths,
  scans: [], summary: { violations: 0, incomplete: 0, passes: 0, inapplicable: 0 },
  limitations: [
    'axe-core detects a valuable automated subset; it does not prove WCAG conformance.',
    'Manual keyboard, screen-reader, zoom/reflow, cognitive, content, and user testing remain necessary.',
    'Review incomplete results; they are not automatically violations.',
    'Only the provided route and selected viewport widths are scanned. Repeat for important routes, states, themes, and locales.',
  ],
};
const browser = launched.browser;
try {
  for (const width of widths) {
    const context = await browser.newContext({ viewport: { width, height: width <= 430 ? 844 : 900 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const scanRecord = { width, url: targetUrl.toString(), violations: [], incomplete: [], passes: 0, inapplicable: 0, pageErrors: [], consoleErrors: [] };
    page.on('pageerror', error => scanRecord.pageErrors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') scanRecord.consoleErrors.push(message.text()); });
    try {
      await page.goto(targetUrl.toString(), { waitUntil: 'domcontentloaded', timeout });
      if (value('wait-for', null)) await page.locator(value('wait-for', '')).first().waitFor({ state: 'visible', timeout });
      await page.evaluate(() => document.fonts?.ready ?? Promise.resolve()).catch(() => {});
      await page.addScriptTag({ content: axe.source });
      const result = await page.evaluate(async tagsToRun => {
        const scan = await window.axe.run(document, { runOnly: { type: 'tag', values: tagsToRun } });
        const serialise = item => ({
          id: item.id, impact: item.impact, help: item.help, helpUrl: item.helpUrl, description: item.description,
          nodes: item.nodes.map(node => ({ target: node.target, summary: node.failureSummary, html: node.html })),
        });
        return {
          violations: scan.violations.map(serialise),
          incomplete: scan.incomplete.map(serialise),
          passes: scan.passes.length,
          inapplicable: scan.inapplicable.length,
        };
      }, tags);
      Object.assign(scanRecord, result);
    } catch (error) {
      scanRecord.runtimeError = error.stack ?? error.message;
    }
    report.scans.push(scanRecord);
    report.summary.violations += scanRecord.violations.length;
    report.summary.incomplete += scanRecord.incomplete.length;
    report.summary.passes += scanRecord.passes;
    report.summary.inapplicable += scanRecord.inapplicable;
    await context.close();
  }
} catch (error) {
  report.runtimeError = error.stack ?? error.message;
} finally {
  await browser.close().catch(() => {});
  if (localServer) await localServer.close().catch(() => {});
}

console.log('\nULTIMATE DESIGN — AXE-CORE ACCESSIBILITY SCAN');
console.log(`Target: ${report.target}`);
console.log(`axe-core: ${report.axeVersion} | tags: ${report.tags.join(', ')}`);
console.log(`Viewports: ${report.widths.join(', ')} CSS px`);
for (const scan of report.scans) {
  console.log(`\nViewport ${scan.width}px — ${scan.violations.length} violation(s), ${scan.incomplete.length} incomplete/manual review, ${scan.passes} passes`);
  for (const item of scan.violations) {
    console.log(`  [${(item.impact ?? 'unknown').toUpperCase()}] ${item.id}: ${item.help} (${item.helpUrl})`);
    for (const node of item.nodes.slice(0, 6)) console.log(`    - ${node.target.join(' ')} — ${(node.summary ?? '').replace(/\s+/g, ' ').slice(0, 220)}`);
  }
  if (scan.runtimeError) console.log(`  Runtime error: ${scan.runtimeError}`);
  if (scan.pageErrors.length) console.log(`  Page errors: ${scan.pageErrors.join(' | ')}`);
  if (scan.consoleErrors.length) console.log(`  Console errors (review): ${scan.consoleErrors.slice(0, 5).join(' | ')}`);
}
if (report.runtimeError) console.error(`UD-AXE: RUNTIME — ${report.runtimeError}`);
console.log(`\nSummary: ${report.summary.violations} violation(s), ${report.summary.incomplete} incomplete, ${report.summary.passes} passes.`);
console.log('This automated subset is not certification. Inspect every result and test important interaction states manually.');
const reportPath = value('report', null);
if (reportPath) {
  await mkdir(dirname(resolve(reportPath)), { recursive: true });
  await writeFile(resolve(reportPath), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(`JSON report: ${resolve(reportPath)}`);
}
const hasFailures = Boolean(report.runtimeError) || report.scans.some(scan => scan.runtimeError || scan.violations.length || scan.pageErrors.length);
if (hasFailures) process.exitCode = 1;
