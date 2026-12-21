/**
 * Shared browser plumbing for ud-check, ud-axe and ud-flows: loopback policy, Playwright/Chromium
 * discovery, and an honest NOT_RUN (exit 3) when the browser stack is missing.
 */
import { requireFirst } from './resolve-module.mjs';

/** True for hosts that can only reach this machine: localhost, *.localhost, 127.0.0.0/8, ::1. */
export function isLoopbackHost(hostname = '') {
  const host = String(hostname).toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host === '::1' || host === '0:0:0:0:0:0:0:1') return true;
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  return Boolean(v4 && Number(v4[1]) === 127 && v4.slice(2).every(part => Number(part) <= 255));
}

/** Resolve Playwright from the project, ULTRON_MODULES_DIR, NODE_PATH or the global root. */
export function loadChromium() {
  const pw = requireFirst(['playwright', 'playwright-core', '@playwright/test']);
  if (!pw) return { why: 'Playwright is not installed (npm install -D playwright && npx playwright install chromium)' };
  const chromium = pw.chromium ?? pw.default?.chromium;
  return chromium ? { chromium } : { why: 'this Playwright package has no Chromium launcher' };
}

/** Launch headless Chromium; a missing browser binary becomes { why } instead of a crash. */
export async function launchChromium(chromium, { headless = true } = {}) {
  const options = { headless, args: ['--no-sandbox'] };
  if (process.env.UD_CHROMIUM_PATH) options.executablePath = process.env.UD_CHROMIUM_PATH;
  try { return { browser: await chromium.launch(options) }; }
  catch (error) {
    const first = String(error.message || error).split('\n').find(line => line.trim()) || 'launch failed';
    return { why: `Chromium did not launch: ${first.slice(0, 200)} (npx playwright install chromium, or set UD_CHROMIUM_PATH)` };
  }
}

/** Print the NOT_RUN line last (kit/smoke.mjs shows the final line) and exit 3. */
export function exitNotRun(tool, why, extra = []) {
  for (const line of extra) console.log(line);
  console.log(`${tool}: NOT_RUN — ${why}`);
  process.exit(3);
}
