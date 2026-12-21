#!/usr/bin/env node
// Verify a deployed preview (or production) URL with the same evidence as local runs, so a phone user gets a link
// that was actually checked. Deploying itself is done by Claude through the host's connector or CLI (Vercel, Render,
// Netlify...) only when the user asked; this tool takes the URL it produced.
// Usage: node preview.mjs <url> [dir] [--flows] [--api] [--visual] [--wait 180] [--json]
// Runs, in order: wait until the URL answers (deploys take a while) → smoke --base --browser --audit --shots
// → flow --passed --base (with --flows; uses test accounts from features "before" steps) → api --base --read-only (with --api)
// → visual --base (with --visual and a committed baseline). Mutating checks (load, API fuzzing) never run here.
// Protected previews (Vercel deployment protection, basic auth) need a bypass header or token from the user:
// config "preview": { "headers": { "x-vercel-protection-bypass": "<from env: ULTRON_PREVIEW_BYPASS>" } } is read from the env var named.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, findRoot, readConfig, runAsync, sleep, writeState, PASS, FAIL, NOT_RUN, verdict, combine, fmtVerdict } from './_lib.mjs';

const a = parseArgs(process.argv.slice(2), ['flows', 'api', 'visual', 'json']);
const url = String(a._.find((x) => /^https?:\/\//.test(x)) || a.base || '').replace(/\/+$/, '');
const root = path.resolve(a._.find((x) => !/^https?:\/\//.test(x)) || findRoot());
const KIT = path.dirname(fileURLToPath(import.meta.url));
const say = (s) => { if (!a.json) console.log(s); };
const done = (v, steps = []) => { writeState(root, { lastPreview: { at: new Date().toISOString(), url, verdict: v } }); if (a.json) console.log(JSON.stringify({ url, verdict: v, steps })); else say(`preview: ${fmtVerdict(v)}${v.detail ? ` · ${v.detail}` : ''}`); process.exit(v.state === PASS ? 0 : v.state === FAIL ? 1 : 2); };
if (!url) done(verdict(FAIL, null, 'usage: preview.mjs <https://preview-url> [dir]'));

const pc = readConfig(root).preview || {};
const headers = {}; for (const [k, v] of Object.entries(pc.headers || {})) { const m = String(v).match(/env:\s*(\w+)/); headers[k] = m ? process.env[m[1]] || '' : v; }

// 1. wait for the deployment to answer
const deadline = Date.now() + Number(a.wait || 180) * 1000; let last = '';
for (;;) {
  try { const r = await fetch(url + '/', { headers, redirect: 'manual', signal: AbortSignal.timeout(20_000) }); last = String(r.status); if (r.status < 500 && r.status !== 404) { if (r.status === 401 || r.status === 403) done(verdict(NOT_RUN, 'unavailable', `${url} answers ${r.status}: the preview is protected; ask the user for a bypass token (config preview.headers)`)); break; } }
  catch (e) { last = String(e.cause?.code || e.name); }
  if (Date.now() > deadline) done(verdict(FAIL, null, `${url} did not come up (${last})`));
  await sleep(5000);
}
say(`preview: ${url} is up (${last}) · verifying`);
const steps = [];
const run = async (name, args) => {
  const r = await runAsync(process.execPath, [path.join(KIT, args[0]), ...args.slice(1)], { cwd: root, timeoutMs: 20 * 60_000, env: { ...process.env, ULTRON_EXTRA_HEADERS: JSON.stringify(headers) } });
  const lastLine = r.out.trim().split('\n').filter(Boolean).pop() || '';
  const v = r.timedOut ? verdict(NOT_RUN, 'inconclusive', 'timed out') : r.code === 0 ? verdict(PASS, null, lastLine.slice(0, 160)) : r.code === 2 ? verdict(NOT_RUN, (lastLine.match(/NOT_RUN\((\w+)\)/) || [])[1] || 'unavailable', lastLine.slice(0, 160)) : verdict(FAIL, null, lastLine.slice(0, 160));
  steps.push({ name, ...v }); say(`${fmtVerdict(v).padEnd(24)} ${name}${v.detail ? ` · ${v.detail}` : ''}`);
};
await run('smoke', ['smoke.mjs', root, '--base', url, '--browser', '--audit', '--shots']);
if (a.flows) await run('flows', ['flow.mjs', root, '--passed', '--base', url, '--no-record']);
if (a.api) await run('api (read-only)', ['api.mjs', root, '--base', url, '--read-only']);
if (a.visual) await run('visual', ['visual.mjs', root, '--base', url]);
done(combine(steps.map((s) => ({ ...s }))), steps);
