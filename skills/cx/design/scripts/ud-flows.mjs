#!/usr/bin/env node
/** Deterministic declarative UI smoke-flow runner. No arbitrary JavaScript is evaluated. */
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { exitNotRun, isLoopbackHost, launchChromium, loadChromium } from './lib/browser.mjs';

const args = process.argv.slice(2);
const HELP = `
Ultimate Design — user-flow smoke runner

Usage:
  node ud-flows.mjs <scenario.json> [options]

Options:
  --validate-only   Validate the scenario without launching a browser
  --out <dir>       Screenshot directory (default: ./ud-flow-shots)
  --timeout <ms>    Per-step timeout, 1,000–120,000 (default: 8,000)
  --report <file>   Write a JSON report
  --headed          Run a visible browser
  --allow-remote    Permit an explicitly approved non-loopback test host
  --help            Show this help

Supported actions:
  goto, click, fill, press, check, uncheck, selectOption,
  expectVisible, expectHidden, expectText, expectValue, expectUrl,
  expectEnabled, expectDisabled, expectChecked, expectUnchecked,
  expectCount, waitFor, screenshot

Prefer semantic targets in scenarios:
  { "target": { "by": "role", "role": "button", "name": "Continue" } }
Other target methods: label, placeholder, text, testId. CSS selector is supported
as a fallback. Each action target must resolve to exactly one element.
No arbitrary JavaScript evaluation is supported.
Exit codes: 0 all flows passed, 1 a flow failed, 2 invalid scenario, 3 NOT_RUN (browser stack missing).
`;

const optionValue = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] && !args[index + 1].startsWith('--') ? args[index + 1] : fallback;
};
const isRecord = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const fail = message => { console.error(message); process.exit(2); };

if (args.includes('--help') || args.includes('-h')) { console.log(HELP); process.exit(0); }
const valueOptions = new Set(['out', 'timeout', 'report']);
const configPath = args.find((arg, index) => !arg.startsWith('--') && !(index > 0 && valueOptions.has(args[index - 1].slice(2))));
if (!configPath) fail(HELP);

let config;
try { config = JSON.parse(await readFile(resolve(configPath), 'utf8')); }
catch (error) { fail(`UD-FLOWS: INPUT — cannot read/parse scenario: ${error.message}`); }

const errors = [];
if (!isRecord(config) || typeof config.baseUrl !== 'string' || !Array.isArray(config.flows) || !config.flows.length) {
  errors.push('Scenario must be an object with baseUrl and a non-empty flows array.');
}
let base;
try {
  base = new URL(config?.baseUrl);
  if (!['http:', 'https:'].includes(base.protocol)) errors.push('baseUrl must use http or https.');
  if (base.username || base.password) errors.push('Credentials are not allowed in baseUrl.');
  if (base.hash) errors.push('Remove the fragment from baseUrl; use flow paths for route selection.');
} catch { errors.push('baseUrl must be a valid absolute URL.'); }
if (base && !args.includes('--allow-remote') && !isLoopbackHost(base.hostname)) {
  errors.push('Remote host blocked by default. Use a local test server, or explicitly pass --allow-remote for an approved non-production test environment.');
}

const actions = new Set([
  'goto', 'click', 'fill', 'press', 'check', 'uncheck', 'selectOption',
  'expectVisible', 'expectHidden', 'expectText', 'expectValue', 'expectUrl',
  'expectEnabled', 'expectDisabled', 'expectChecked', 'expectUnchecked',
  'expectCount', 'waitFor', 'screenshot',
]);
const targetActions = new Set([
  'click', 'fill', 'press', 'check', 'uncheck', 'selectOption',
  'expectVisible', 'expectHidden', 'expectText', 'expectValue',
  'expectEnabled', 'expectDisabled', 'expectChecked', 'expectUnchecked', 'expectCount', 'waitFor',
]);
const valueActions = new Set(['fill', 'press', 'selectOption', 'expectText', 'expectValue', 'expectUrl']);
const targetMethods = new Set(['role', 'label', 'placeholder', 'text', 'testId']);

function validateSameOrigin(path, label) {
  if (typeof path !== 'string' || !path.trim()) { errors.push(`${label}: path must be a non-empty string.`); return; }
  try {
    const candidate = new URL(path, base);
    if (candidate.origin !== base.origin) errors.push(`${label}: navigation must stay on the baseUrl origin.`);
    if (!['http:', 'https:'].includes(candidate.protocol)) errors.push(`${label}: only http/https navigation is allowed.`);
    if (candidate.username || candidate.password) errors.push(`${label}: embedded credentials are not allowed.`);
  } catch { errors.push(`${label}: invalid URL/path.`); }
}

for (const [flowIndex, flow] of (config?.flows ?? []).entries()) {
  const flowLabel = `Flow ${flowIndex + 1}`;
  if (!isRecord(flow) || typeof flow.name !== 'string' || !flow.name.trim() || !Array.isArray(flow.steps) || !flow.steps.length) {
    errors.push(`${flowLabel} needs a non-empty name and non-empty steps array.`);
    continue;
  }
  if (flow.path !== undefined) validateSameOrigin(flow.path, `${flowLabel}.path`);
  if (flow.viewport !== undefined) {
    if (!isRecord(flow.viewport) || !Number.isInteger(flow.viewport.width) || !Number.isInteger(flow.viewport.height) || flow.viewport.width < 240 || flow.viewport.width > 3840 || flow.viewport.height < 320 || flow.viewport.height > 3000) {
      errors.push(`${flowLabel}.viewport must contain integer width (240–3840) and height (320–3000).`);
    }
  }
  if (flow.colorScheme !== undefined && !['light', 'dark', 'no-preference'].includes(flow.colorScheme)) errors.push(`${flowLabel}.colorScheme must be light, dark, or no-preference.`);
  if (flow.reducedMotion !== undefined && !['reduce', 'no-preference'].includes(flow.reducedMotion)) errors.push(`${flowLabel}.reducedMotion must be reduce or no-preference.`);
  if (flow.locale !== undefined && (typeof flow.locale !== 'string' || !flow.locale.trim())) errors.push(`${flowLabel}.locale must be a non-empty locale string.`)
  for (const [stepIndex, step] of flow.steps.entries()) {
    const label = `${flowLabel}, step ${stepIndex + 1}`;
    if (!isRecord(step) || !actions.has(step.action)) { errors.push(`${label}: unsupported or missing action '${step?.action}'.`); continue; }
    if (targetActions.has(step.action)) {
      const hasSelector = typeof step.selector === 'string' && step.selector.trim().length > 0;
      const hasTarget = isRecord(step.target);
      if (hasSelector === hasTarget) errors.push(`${label}: provide exactly one of selector or target.`);
      if (hasTarget) {
        const { by, role, name, value } = step.target;
        if (!targetMethods.has(by)) errors.push(`${label}: target.by must be one of ${[...targetMethods].join(', ')}.`);
        if (by === 'role' && (typeof role !== 'string' || !role.trim() || typeof name !== 'string' || !name.trim())) errors.push(`${label}: role target requires non-empty role and name.`);
        if (by && by !== 'role' && (typeof (value ?? name) !== 'string' || !(value ?? name).trim())) errors.push(`${label}: ${by} target requires a non-empty string value.`);
        if (step.target.exact !== undefined && typeof step.target.exact !== 'boolean') errors.push(`${label}: target.exact must be a boolean.`);
      }
    }
    if (valueActions.has(step.action) && typeof step.value !== 'string' && !(step.action === 'expectText' && typeof step.text === 'string')) {
      errors.push(`${label}: ${step.action} requires a string value (or text for expectText).`);
    }
    if (step.action === 'goto') validateSameOrigin(step.path, `${label}.path`);
    if (step.action === 'expectCount' && (!Number.isInteger(step.count) || step.count < 0)) errors.push(`${label}: expectCount requires a non-negative integer count.`);
    if (step.action === 'waitFor' && step.state !== undefined && !['attached', 'detached', 'visible', 'hidden'].includes(step.state)) errors.push(`${label}: waitFor state must be attached, detached, visible, or hidden.`);
    if (step.action === 'screenshot' && step.name !== undefined && typeof step.name !== 'string') errors.push(`${label}: screenshot name must be a string.`);
  }
}

if (errors.length) fail(`UD-FLOWS: INVALID SCENARIO\n${errors.map(error => `- ${error}`).join('\n')}`);
if (args.includes('--validate-only')) {
  const stepCount = config.flows.reduce((sum, flow) => sum + flow.steps.length, 0);
  console.log(`UD-FLOWS: CONFIG VALID — ${config.flows.length} flow(s), ${stepCount} step(s).`);
  process.exit(0);
}

const loaded = loadChromium();
if (!loaded.chromium) exitNotRun('UD-FLOWS', `${loaded.why}; the scenario itself is valid (--validate-only passes)`);

const timeout = Math.min(120000, Math.max(1000, Number(optionValue('timeout', '8000')) || 8000));
const outputDir = resolve(optionValue('out', 'ud-flow-shots'));
const report = {
  scenario: resolve(configPath), baseUrl: base.toString(), checkedAt: new Date().toISOString(),
  flows: [], summary: { passed: 0, failed: 0 }, limitations: [
    'Only authored steps and assertions are covered.',
    'Use synthetic test data; reports and screenshots may contain visible page content.',
    'This smoke runner is not a complete accessibility or usability test.',
  ],
};
const launched = await launchChromium(loaded.chromium, { headless: !args.includes('--headed') });
if (!launched.browser) exitNotRun('UD-FLOWS', launched.why);
const browser = launched.browser;

function locatorFor(page, step) {
  if (step.selector) return page.locator(step.selector);
  const target = step.target;
  const exact = target.exact ?? true;
  const value = target.value ?? target.name;
  switch (target.by) {
    case 'role': return page.getByRole(target.role, { name: target.name, exact });
    case 'label': return page.getByLabel(value, { exact });
    case 'placeholder': return page.getByPlaceholder(value, { exact });
    case 'text': return page.getByText(value, { exact });
    case 'testId': return page.getByTestId(value);
    default: throw new Error(`Unsupported locator method: ${target.by}`);
  }
}

async function pollUntil(check, timeoutMs, message) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() <= deadline) {
    try { if (await check()) return; } catch (error) { lastError = error; }
    await new Promise(resolvePromise => setTimeout(resolvePromise, 100));
  }
  throw new Error(message ?? lastError?.message ?? 'Expected condition was not met before timeout.');
}

try {
  await mkdir(outputDir, { recursive: true });

  for (const [flowIndex, flow] of config.flows.entries()) {
    const viewport = flow.viewport ?? { width: 1280, height: 850 };
    const context = await browser.newContext({
      viewport,
      locale: flow.locale ?? 'en-US',
      colorScheme: flow.colorScheme ?? 'light',
      reducedMotion: flow.reducedMotion ?? 'no-preference',
    });
    const page = await context.newPage();
    const flowResult = { name: flow.name, viewport, steps: [], pageErrors: [], consoleErrors: [], status: 'PASS' };

    // Block off-origin top-level navigations before the browser follows them.
    // Cross-origin subresources (images, fonts, API requests) are intentionally not blocked here.
    await context.route('**/*', async route => {
      const request = route.request();
      if (request.isNavigationRequest()) {
        let isTopLevel = false;
        try { isTopLevel = request.frame().parentFrame() === null; } catch { /* detached frame */ }
        if (isTopLevel) {
          let requestOrigin = null;
          try { requestOrigin = new URL(request.url()).origin; } catch { /* unsupported navigation URL */ }
          if (requestOrigin !== base.origin) {
            const attemptedUrl = request.url();
            flowResult.externalNavigations ??= [];
            if (!flowResult.externalNavigations.includes(attemptedUrl)) flowResult.externalNavigations.push(attemptedUrl);
            await route.abort('blockedbyclient');
            return;
          }
        }
      }
      await route.continue();
    });

    page.on('pageerror', error => flowResult.pageErrors.push(error.message));
    page.on('framenavigated', frame => {
      if (frame !== page.mainFrame() || !frame.url() || frame.url() === 'about:blank') return;
      try {
        if (new URL(frame.url()).origin !== base.origin) {
          flowResult.externalNavigations ??= [];
          if (!flowResult.externalNavigations.includes(frame.url())) flowResult.externalNavigations.push(frame.url());
        }
      } catch { /* ignore non-HTTP transient URLs */ }
    });
    page.on('console', message => { if (message.type() === 'error') flowResult.consoleErrors.push(message.text()); });

    try {
      const startUrl = flow.path ? new URL(flow.path, base) : base;
      if (startUrl.origin !== base.origin) throw new Error('Flow start URL left the approved base origin.');
      await page.goto(startUrl.toString(), { waitUntil: 'domcontentloaded', timeout });

      for (const [stepIndex, step] of flow.steps.entries()) {
        const stepResult = { action: step.action, target: step.target ?? step.selector ?? null, status: 'PASS' };
        try {
          if (step.action === 'goto') {
            const nextUrl = new URL(step.path, base);
            if (nextUrl.origin !== base.origin) throw new Error('goto attempted to leave the approved base origin.');
            await page.goto(nextUrl.toString(), { waitUntil: 'domcontentloaded', timeout });
          } else if (step.action === 'screenshot') {
            const safeName = (step.name ?? 'checkpoint').replace(/[^a-z0-9_-]/gi, '-').slice(0, 40) || 'checkpoint';
            const filename = `${String(flowIndex + 1).padStart(2, '0')}-${String(stepIndex + 1).padStart(2, '0')}-${safeName}.png`;
            const screenshotPath = resolve(outputDir, filename);
            await page.screenshot({ path: screenshotPath, fullPage: Boolean(step.fullPage) });
            stepResult.screenshot = screenshotPath;
          } else if (step.action === 'expectUrl') {
            const expected = step.value;
            await page.waitForFunction(value => location.href.includes(value), expected, { timeout });
          } else if (step.action === 'expectCount') {
            const locator = step.selector ? page.locator(step.selector) : locatorFor(page, step);
            await pollUntil(async () => (await locator.count()) === step.count, timeout, `Expected ${step.count} matching elements.`);
          } else {
            const locator = locatorFor(page, step);
            if (step.action === 'expectHidden' || (step.action === 'waitFor' && step.state === 'hidden')) {
              await locator.waitFor({ state: 'hidden', timeout });
            } else if (step.action === 'waitFor') {
              await locator.waitFor({ state: step.state ?? 'visible', timeout });
            } else {
              // Content often renders after the previous step: wait (up to the step timeout) for exactly one match.
              let count = 0;
              await pollUntil(async () => (count = await locator.count()) === 1, timeout).catch(() => {
                throw new Error(`Target must match exactly one element; found ${count} after ${timeout} ms.`);
              });
              switch (step.action) {
                case 'click': await locator.click({ timeout }); break;
                case 'fill': await locator.fill(step.value, { timeout }); break;
                case 'press': await locator.press(step.value, { timeout }); break;
                case 'check': await locator.check({ timeout }); break;
                case 'uncheck': await locator.uncheck({ timeout }); break;
                case 'selectOption': await locator.selectOption(step.value, { timeout }); break;
                case 'expectVisible': await locator.waitFor({ state: 'visible', timeout }); break;
                case 'expectText': {
                  const expected = step.text ?? step.value;
                  await pollUntil(async () => (await locator.innerText()).includes(expected), timeout, `Expected visible text to include: ${expected}`);
                  break;
                }
                case 'expectValue':
                  await pollUntil(async () => (await locator.inputValue()) === step.value, timeout, 'Input value did not match the expected value.');
                  break;
                case 'expectEnabled': await pollUntil(() => locator.isEnabled(), timeout, 'Element did not become enabled.'); break;
                case 'expectDisabled': await pollUntil(async () => !(await locator.isEnabled()), timeout, 'Element did not become disabled.'); break;
                case 'expectChecked': await pollUntil(() => locator.isChecked(), timeout, 'Element did not become checked.'); break;
                case 'expectUnchecked': await pollUntil(async () => !(await locator.isChecked()), timeout, 'Element did not become unchecked.'); break;
                default: throw new Error(`Unhandled action: ${step.action}`);
              }
            }
          }
          stepResult.url = page.url();
        } catch (error) {
          stepResult.status = 'FAIL';
          stepResult.error = error.message;
          flowResult.status = 'FAIL';
        }
        flowResult.steps.push(stepResult);
        if (stepResult.status === 'FAIL') break;
      }
    } catch (error) {
      flowResult.status = 'FAIL';
      flowResult.error = error.message;
    }

    if (flowResult.pageErrors.length || flowResult.externalNavigations?.length) flowResult.status = 'FAIL';
    report.flows.push(flowResult);
    if (flowResult.status === 'PASS') report.summary.passed += 1;
    else report.summary.failed += 1;
    await context.close();
  }
} catch (error) {
  report.runtimeError = error.stack ?? error.message;
} finally {
  await browser.close().catch(() => {});
}

for (const flow of report.flows) {
  console.log(`\n[${flow.status}] ${flow.name}`);
  for (const [index, step] of flow.steps.entries()) {
    const target = typeof step.target === 'string' ? step.target : step.target?.name ?? step.target?.value ?? step.target?.role ?? '';
    console.log(`  ${step.status} ${index + 1}. ${step.action}${target ? ` — ${target}` : ''}${step.error ? ` — ${step.error}` : ''}`);
  }
  if (flow.pageErrors.length) console.log(`  Uncaught page errors: ${flow.pageErrors.join(' | ')}`);
  if (flow.externalNavigations?.length) console.log(`  Off-origin top-level navigation blocked: ${flow.externalNavigations.join(' | ')}`);
  if (flow.consoleErrors.length) console.log(`  Console errors (review): ${flow.consoleErrors.slice(0, 5).join(' | ')}`);
}
if (report.runtimeError) console.error(`UD-FLOWS: RUNTIME — ${report.runtimeError}`);
console.log(`\nUD-FLOWS: ${report.summary.passed} passed, ${report.summary.failed} failed. Only authored scenarios are covered.`);
const reportPath = optionValue('report', null);
if (reportPath) {
  await mkdir(dirname(resolve(reportPath)), { recursive: true });
  await writeFile(resolve(reportPath), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(`JSON report: ${resolve(reportPath)}`);
}
if (report.runtimeError || report.summary.failed || report.flows.length !== config.flows.length) process.exitCode = 1;
