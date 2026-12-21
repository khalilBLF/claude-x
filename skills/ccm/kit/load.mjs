#!/usr/bin/env node
// Load test: hammer a few routes with N concurrent clients for a fixed time; report RPS, latency percentiles and errors.
// Usage: node load.mjs [dir] [--routes /,/api/health] [--duration 15] [--concurrency 20] [--p95 800] [--p99 2000]
//                     [--errors 1] [--min-rps 0] [--warmup 2] [--base URL] [--allow-remote] [--cmd "..."] [--dev] [--json]
// Budgets (FAIL when exceeded): p95/p99 latency in ms, error rate in %, minimum requests per second.
// Config "load": { "routes": ["/api/health"], "duration": 15, "concurrency": 20, "budgets": { "p95": 800, "p99": 2000, "errors": 1, "minRps": 0 },
//                  "headers": { "cookie": "session=test" } }
// Safety: a non-loopback --base needs --allow-remote and the owner's consent (a load test against someone else's server is an attack;
// against production it can hurt real users). Tests the app from this machine: numbers compare runs, they are not capacity planning.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, findRoot, readConfig, ultronDir, relPath, writeState, sleep, PASS, FAIL, NOT_RUN, verdict, fmtVerdict } from './_lib.mjs';
import { openApp } from './_app.mjs';

const a = parseArgs(process.argv.slice(2), ['json', 'allow-remote', 'dev']);
const root = path.resolve(a._[0] || findRoot());
const lc = (readConfig(root).load) || {}; const bud = lc.budgets || {};
const routes = String(a.routes || '').split(',').filter(Boolean).length ? String(a.routes).split(',').filter(Boolean) : (lc.routes || ['/']);
const duration = Math.min(600, Math.max(1, Number(a.duration ?? lc.duration ?? 15)));
const concurrency = Math.min(500, Math.max(1, Number(a.concurrency ?? lc.concurrency ?? 20)));
const warmup = Math.max(0, Number(a.warmup ?? lc.warmup ?? 2));
const budgets = { p95: Number(a.p95 ?? bud.p95 ?? 800), p99: Number(a.p99 ?? bud.p99 ?? 2000), errors: Number(a.errors ?? bud.errors ?? 1), minRps: Number(a['min-rps'] ?? bud.minRps ?? 0) };
const say = (s) => { if (!a.json) console.log(s); };

function finish(v, report = {}) {
  const file = path.join(ultronDir(root, 'reports'), 'load.json');
  fs.writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), verdict: v, budgets, ...report }, null, 1));
  writeState(root, { lastLoad: { at: new Date().toISOString(), verdict: v } });
  if (a.json) console.log(JSON.stringify({ verdict: v, budgets, ...report }));
  else say(`load: ${fmtVerdict(v)}${v.detail ? ` · ${v.detail}` : ''} · report ${relPath(root, file)}`);
  process.exit(v.state === PASS ? 0 : v.state === FAIL ? 1 : 2);
}

if (a.base) {
  const host = (() => { try { return new URL(a.base).hostname; } catch { return ''; } })();
  if (!host) finish(verdict(FAIL, null, `invalid --base ${a.base}`));
  if (!/^(localhost|127\.\d+\.\d+\.\d+|\[?::1\]?)$/.test(host) && !a['allow-remote']) finish(verdict(NOT_RUN, 'skipped', `${host} is not local: load-testing it needs --allow-remote and the owner's consent`));
}
const app = await openApp({ root, base: a.base, prod: !a.dev, cmd: a.cmd, logName: 'load-server' });
if (app.verdict) finish(app.verdict);

const headers = lc.headers || {};
const lat = []; const codes = {}; let errors = 0; let netErrors = 0; const errSamples = [];
const hit = async (url, record) => {
  const t = performance.now();
  try {
    const r = await fetch(url, { headers, redirect: 'manual', signal: AbortSignal.timeout(30_000) });
    await r.arrayBuffer();
    if (!record) return;
    lat.push(performance.now() - t); codes[r.status] = (codes[r.status] || 0) + 1;
    if (r.status >= 500) { errors++; if (errSamples.length < 5) errSamples.push(`${r.status} ${url.replace(app.base, '')}`); }
  } catch (e) {
    if (!record) return;
    errors++; netErrors++; if (errSamples.length < 5) errSamples.push(`${String(e.cause?.code || e.name)} ${url.replace(app.base, '')}`);
  }
};
try {
  // Sanity first: every route must answer once before it is loaded.
  for (const r of routes) {
    try { const res = await fetch(app.base + r, { headers, redirect: 'manual', signal: AbortSignal.timeout(30_000) }); await res.arrayBuffer(); if (res.status >= 500) { app.stop(); finish(verdict(FAIL, null, `${r} answers ${res.status} before any load: fix it first`)); } }
    catch (e) { app.stop(); finish(verdict(FAIL, null, `${r} unreachable before any load (${String(e.cause?.code || e.message).slice(0, 80)})`)); }
  }
  say(`load: ${concurrency} clients × ${duration}s on ${routes.join(', ')} (${app.base}${a.base ? '' : ', local build'})`);
  const run = async (secs, record) => {
    const end = Date.now() + secs * 1000; let i = 0;
    await Promise.all(Array.from({ length: concurrency }, async () => { while (Date.now() < end) { const r = routes[i++ % routes.length]; await hit(app.base + r, record); } }));
  };
  if (warmup) await run(warmup, false);
  const t0 = performance.now(); await run(duration, true); const elapsed = (performance.now() - t0) / 1000;
  await sleep(50);
  const sorted = [...lat].sort((x, y) => x - y);
  const pct = (p) => (sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]) : null);
  const total = lat.length + netErrors;
  const stats = { requests: total, rps: Math.round(total / elapsed), p50: pct(50), p95: pct(95), p99: pct(99), max: sorted.length ? Math.round(sorted[sorted.length - 1]) : null, errorRate: total ? +((100 * errors) / total).toFixed(2) : 100, codes, errorSamples: errSamples, concurrency, duration, routes };
  say(`  ${stats.requests} requests · ${stats.rps} req/s · p50 ${stats.p50} ms · p95 ${stats.p95} ms · p99 ${stats.p99} ms · max ${stats.max} ms · errors ${stats.errorRate}% · codes ${JSON.stringify(codes)}`);
  if (errSamples.length) say(`  error samples: ${errSamples.join(' | ')}`);
  const over = [];
  if (!total) over.push('no request completed');
  if (stats.p95 !== null && stats.p95 > budgets.p95) over.push(`p95 ${stats.p95} ms > ${budgets.p95}`);
  if (stats.p99 !== null && stats.p99 > budgets.p99) over.push(`p99 ${stats.p99} ms > ${budgets.p99}`);
  if (stats.errorRate > budgets.errors) over.push(`errors ${stats.errorRate}% > ${budgets.errors}%`);
  if (budgets.minRps && stats.rps < budgets.minRps) over.push(`${stats.rps} req/s < ${budgets.minRps}`);
  app.stop();
  finish(over.length ? verdict(FAIL, null, over.join('; ')) : verdict(PASS, null, `within budgets (p95 ≤ ${budgets.p95} ms, errors ≤ ${budgets.errors}%)`), { stats });
} catch (e) { app.stop(); finish(verdict(NOT_RUN, 'inconclusive', String(e.message).slice(0, 200))); }
