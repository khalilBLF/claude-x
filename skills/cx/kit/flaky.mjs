#!/usr/bin/env node
// Flaky-test detector: runs the same test command N times in a row and compares the runs.
// A test that passes on one run and fails on the next is not fixed by a retry: it hides a race, shared state,
// time or order dependence, or an unseeded random value. This tool turns "it failed once in CI" into evidence.
// Usage: node flaky.mjs [dir] [--cmd "<test command>"] [--runs 10] [--timeout 300] [--stop-on-flake] [--json]
//   --cmd   the command to repeat (default: the project's test command, see detectTestCmd in _lib.mjs)
//   Each run gets ULTRON_FLAKY_RUN=<n> and a fresh ULTRON_FLAKY_SEED in its environment.
// Verdict: PASS (every run green) · FAIL(flaky: mixed results) · FAIL(always_fails: red every run, a real failure)
//          NOT_RUN(no_runner | unavailable | inconclusive: every run timed out | empty: no test ran) — never green.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, findRoot, runAsync, stripAnsi, compress, detectTestCmd, testEnv, testRunVerdict, PASS, FAIL, NOT_RUN, verdict, fmtVerdict } from './_lib.mjs';

const a = parseArgs(process.argv.slice(2), ['json', 'stop-on-flake']);
const root = path.resolve(a._[0] || findRoot());
const runs = Math.max(2, Math.min(200, Number(a.runs || 10)));
const timeoutMs = Number(a.timeout || 300) * 1000;
const cmd = a.cmd ? String(a.cmd) : detectTestCmd(root);

// Failing test names from the common runners' output (node:test, jest/vitest, mocha, pytest, go, cargo, rspec).
export function failingNames(text) {
  const names = new Set();
  const pats = [
    /^\s*not ok \d+ - (.+?)\s*(#.*)?$/gm,                      // node:test / TAP
    /^\s*(?:✕|×|✗)\s+(.+?)(?:\s+\(\d+(?:\.\d+)?\s*m?s\))?$/gm, // jest, vitest
    /^\s*FAIL\s+(\S+\s+>\s+.+)$/gm,                             // vitest "FAIL file > test"
    /^FAILED\s+(\S+::\S+)/gm,                                   // pytest -q summary
    /^\s*--- FAIL: (\S+)/gm,                                    // go test
    /^test (\S+) \.\.\. FAILED$/gm,                             // cargo test
    /^\s*\d+\) (.+)$/gm,                                        // mocha / rspec numbered failures
  ];
  for (const re of pats) for (const m of text.matchAll(re)) { const n = m[1].trim(); if (n && n.length < 200) names.add(n); }
  return [...names];
}

async function main() {
  const out = (v, extra = {}) => {
    if (a.json) console.log(JSON.stringify({ verdict: v, ...extra }));
    else {
      console.log(`flaky: ${fmtVerdict(v)}${v.detail ? ' · ' + v.detail : ''}`);
      if (extra.tests && extra.tests.length) for (const t of extra.tests.slice(0, 15)) console.log(`  ${t.fails}/${extra.ran} failed: ${t.name}`);
      if (extra.sample) console.log('  first failing run:\n' + extra.sample.split('\n').map((l) => '    ' + l).join('\n'));
      if (v.state === FAIL && v.reason === 'flaky') console.log('  next: read knowledge/domains/testing/MODULE.md (flaky tests): find the shared state, time, order or seed; never add a retry to hide it');
    }
    process.exit(v.state === PASS ? 0 : v.state === FAIL ? 1 : 2);
  };
  if (!cmd) out(verdict(NOT_RUN, 'no_runner', 'no test command found: pass --cmd "<test command>"'));

  const results = [];
  for (let i = 1; i <= runs; i++) {
    const env = testEnv({ ULTRON_FLAKY_RUN: String(i), ULTRON_FLAKY_SEED: String(Math.floor(Math.random() * 2 ** 31)) });
    const r = await runAsync(cmd, [], { cwd: root, shellLine: true, timeoutMs, env });
    // A missing runner is not "red on every run": it is NOT_RUN(unavailable), decided on the first run.
    const tv = testRunVerdict(r);
    if (tv.state === NOT_RUN && tv.reason === 'unavailable') out(verdict(NOT_RUN, 'unavailable', tv.detail), { cmd });
    const text = stripAnsi(r.out || '');
    const state = r.timedOut ? 'TIMEOUT' : tv.reason === 'empty' ? 'EMPTY' : r.code === 0 ? 'PASS' : 'FAIL';
    results.push({ run: i, state, code: r.code, ms: r.ms, failed: state === 'FAIL' ? failingNames(text) : [], tail: state !== 'PASS' ? compress(text, { maxLines: 10, tail: 4 }).join('\n') : '' });
    const p = results.some((x) => x.state === 'PASS'), f = results.some((x) => x.state !== 'PASS');
    if (a['stop-on-flake'] && p && f) break;
  }
  const ran = results.length;
  const passed = results.filter((r) => r.state === 'PASS').length;
  const timeouts = results.filter((r) => r.state === 'TIMEOUT').length;
  const failed = ran - passed - timeouts;
  const counts = new Map();
  for (const r of results) for (const n of r.failed) counts.set(n, (counts.get(n) || 0) + 1);
  const tests = [...counts].map(([name, fails]) => ({ name, fails, flaky: fails < ran })).sort((x, y) => y.fails - x.fails);
  const ms = results.map((r) => r.ms).sort((x, y) => x - y);
  const extra = { cmd, ran, passed, failed, timeouts, tests, runs: results.map(({ tail, ...r }) => r), medianMs: ms[Math.floor(ms.length / 2)], sample: (results.find((r) => r.state !== 'PASS') || {}).tail || '' };
  const ratio = `${passed}/${ran} runs passed`;
  if (timeouts === ran) out(verdict(NOT_RUN, 'inconclusive', `every run timed out after ${timeoutMs / 1000}s`), extra);
  if (results.every((r) => r.state === 'EMPTY')) out(verdict(NOT_RUN, 'empty', 'no test ran in any run: nothing to compare'), extra);
  if (passed === ran) out(verdict(PASS, null, `stable: ${ratio}`), extra);
  if (passed === 0 && timeouts === 0) {
    // Red every time: a real failure unless different tests fail on different runs.
    const varies = tests.some((t) => t.flaky);
    out(verdict(FAIL, varies ? 'flaky' : 'always_fails', varies ? `red every run, but different tests fail each time (${ratio})` : `red on every run (${ratio}): a real failure, not flakiness`), extra);
  }
  out(verdict(FAIL, 'flaky', `${ratio}${timeouts ? `, ${timeouts} timed out` : ''}${tests.length ? `; ${tests.filter((t) => t.flaky).length} test(s) differ between runs` : ''}`), extra);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
