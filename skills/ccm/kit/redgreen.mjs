#!/usr/bin/env node
// Red-green proof for a bug fix or a new behaviour: the new/changed tests must FAIL on the old code and PASS on the new.
// A test that passes before the fix proves nothing (it does not catch the bug); a fix that only passes its own test
// after changing the test is caught here too.
// How: the changed test files are copied into a temporary git worktree of the base commit (old source, new tests) and
// run there (expect FAIL), then run in the working tree (expect PASS). Dependency folders are symlinked, never copied.
// Usage: node redgreen.mjs [dir] [--base HEAD] [--tests a.test.ts,b_test.py] [--cmd "<test command>"] [--timeout 300] [--json]
//   --cmd   the command that runs the tests; "{files}" is replaced with the test files (default: detected runner)
// Verdict: PASS (red before, green after) · FAIL (green before = test does not catch it; red after = fix incomplete)
//          NOT_RUN(no_git | no_tests_changed | no_source_changed | no_runner | timeout | worktree) — never treated as green.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs, findRoot, runSync, runAsync, readPkg, pythonBin, shQuote, stripAnsi, compress, testRunVerdict, TESTS_RAN, PASS, FAIL, NOT_RUN, verdict, fmtVerdict } from './_lib.mjs';

const a = parseArgs(process.argv.slice(2), ['json']);
const root = path.resolve(a._[0] || findRoot());
const base = String(a.base || 'HEAD');
const timeoutMs = Number(a.timeout || 300) * 1000;
const TEST_RE = /(\.|\/)(test|spec)s?\.[a-z]+$|(^|\/)(__tests__|tests?|e2e|spec)\/.+\.[a-z]+$|(^|\/)test_[^/]+\.py$|_test\.(py|go)$|Tests?\.(cs|java|kt|swift)$|_spec\.rb$/i;
const SRC_RE = /\.(m?[jt]sx?|cjs|py|go|rs|java|kts?|cs|fs|php|rb|ex|exs|swift|dart|c|cc|cpp|h|hpp|ino|vue|svelte|lua|gd|sql|prisma)$/i;

function out(v, extra = {}) {
  if (a.json) console.log(JSON.stringify({ verdict: v, ...extra }));
  else {
    console.log(`redgreen: ${fmtVerdict(v)}${v.detail ? ' · ' + v.detail : ''}`);
    if (extra.before) console.log(`  before (${base}, old code + new tests): ${extra.before.state}${extra.before.tail ? '\n' + indent(extra.before.tail) : ''}`);
    if (extra.after) console.log(`  after (working tree): ${extra.after.state}${extra.after.tail ? '\n' + indent(extra.after.tail) : ''}`);
  }
  process.exit(v.state === PASS ? 0 : v.state === FAIL ? 1 : 2);
}
const indent = (s) => s.split('\n').map((l) => '    ' + l).join('\n');

const git = (args, cwd = root) => runSync('git', args, { cwd });
if (git(['rev-parse', '--is-inside-work-tree']).status !== 0) out(verdict(NOT_RUN, 'no_git', 'red-green needs a git repository to rebuild the old code'));
if (git(['rev-parse', '--verify', '--quiet', base + '^{commit}']).status !== 0) out(verdict(NOT_RUN, 'no_git', `base "${base}" is not a commit`));
const top = git(['rev-parse', '--show-toplevel']).stdout.trim();

// Changed files against the base: tracked diff plus untracked files.
const lines = (r) => (r.status === 0 ? r.stdout.split('\n').map((s) => s.trim()).filter(Boolean) : []);
const changed = [...new Set([...lines(git(['diff', '--name-only', base, '--', '.'], top)), ...lines(git(['ls-files', '--others', '--exclude-standard'], top))])]
  .filter((f) => fs.existsSync(path.join(top, f)));
const tests = a.tests ? String(a.tests).split(',').map((s) => s.trim()).filter(Boolean) : changed.filter((f) => TEST_RE.test(f));
const source = changed.filter((f) => SRC_RE.test(f) && !TEST_RE.test(f));
if (!tests.length) out(verdict(NOT_RUN, 'no_tests_changed', 'no new or changed test file since ' + base + ': write the failing test first (it is the proof the bug existed)'));
if (!source.length && !a.cmd) out(verdict(NOT_RUN, 'no_source_changed', 'only tests changed: nothing to compare (red-green proves a fix or a feature in source code)'));

// Test runner: --cmd wins; otherwise detect from the project.
function detectCmd() {
  const pkg = readPkg(root) || {};
  const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  const js = tests.filter((f) => /\.(m?[jt]sx?|cjs)$/.test(f));
  const py = tests.filter((f) => f.endsWith('.py'));
  const go = tests.filter((f) => f.endsWith('_test.go'));
  const rs = tests.filter((f) => f.endsWith('.rs'));
  if (js.length) {
    if (deps.vitest) return `npx --no-install vitest run {files}`;
    if (deps.jest) return `npx --no-install jest {files}`;
    if (deps.mocha) return `npx --no-install mocha {files}`;
    if (deps['@playwright/test']) return `npx --no-install playwright test {files}`;
    return `node --test {files}`;
  }
  if (py.length) return `${shQuote(pythonBin(root))} -m pytest -q {files}`;
  if (go.length) return `go test ${[...new Set(go.map((f) => './' + path.dirname(f)))].join(' ')}`;
  if (rs.length || fs.existsSync(path.join(root, 'Cargo.toml'))) return 'cargo test';
  return null;
}
const tmpl = a.cmd ? String(a.cmd) : detectCmd();
if (!tmpl) out(verdict(NOT_RUN, 'no_runner', 'could not tell how to run ' + tests.join(', ') + ': pass --cmd "<command> {files}"'));
const relRoot = path.relative(top, root).replace(/\\/g, '/');
const filesArg = tests.map((f) => shQuote(relRoot && f.startsWith(relRoot + '/') ? f.slice(relRoot.length + 1) : f)).join(' ');
const cmd = tmpl.includes('{files}') ? tmpl.replace('{files}', filesArg) : tmpl;

// Worktree of the base commit with the new tests copied in.
const wt = fs.mkdtempSync(path.join(os.tmpdir(), 'ultron-redgreen-'));
let added = false;
const cleanup = () => { try { if (added) git(['worktree', 'remove', '--force', wt], top); } catch {} try { fs.rmSync(wt, { recursive: true, force: true }); } catch {} try { git(['worktree', 'prune'], top); } catch {} };
process.on('exit', cleanup);
const add = git(['worktree', 'add', '--detach', '--quiet', wt, base], top);
if (add.status !== 0) out(verdict(NOT_RUN, 'worktree', (add.stderr || add.stdout || '').trim().split('\n')[0].slice(0, 200)));
added = true;
for (const f of tests) {
  const src = path.join(top, f); const dst = path.join(wt, f);
  fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.copyFileSync(src, dst);
}
// Test helpers and fixtures that changed with the tests (not source files) also travel, so the old code is the only difference.
for (const f of changed) if (!tests.includes(f) && !SRC_RE.test(f) && /(^|\/)(fixtures?|__fixtures__|testdata|conftest\.py|test[-_]?utils?)/i.test(f)) {
  fs.mkdirSync(path.dirname(path.join(wt, f)), { recursive: true }); fs.copyFileSync(path.join(top, f), path.join(wt, f));
}
const wtRoot = path.join(wt, relRoot);
// From the package folder and, in a monorepo with hoisted node_modules, from the repository top.
for (const [from, to] of relRoot ? [[root, wtRoot], [top, wt]] : [[root, wtRoot]]) for (const d of ['node_modules', '.venv', 'venv', 'vendor', 'target', '.dart_tool', 'Pods']) {
  const s = path.join(from, d); const t = path.join(to, d);
  if (fs.existsSync(s) && !fs.existsSync(t)) { try { fs.symlinkSync(s, t, 'junction'); } catch {} }
}
for (const f of ['.env.test', '.env.local', '.env']) { const s = path.join(root, f); if (fs.existsSync(s) && !fs.existsSync(path.join(wtRoot, f))) { try { fs.copyFileSync(s, path.join(wtRoot, f)); } catch {} } }

async function run(cwd) {
  // NODE_TEST_CONTEXT (set when this runs under node --test) makes a nested `node --test` report to the parent and exit 0: drop it.
  const { NODE_TEST_CONTEXT, ...env } = process.env;
  const r = await runAsync(cmd, [], { cwd, shellLine: true, timeoutMs, env: { ...env, CI: '1', FORCE_COLOR: '0' } });
  const text = stripAnsi(r.out || '');
  const tv = testRunVerdict(r);
  // The runner itself is missing (exit 127, npx without the package, no pytest): no verdict about the code.
  const missing = tv.reason === 'unavailable' || (!TESTS_RAN.test(text) && /npx canceled due to missing packages|could not determine executable to run|No module named pytest|: command not found/i.test(text));
  const state = r.timedOut ? 'TIMEOUT' : missing ? 'ERROR' : tv.reason === 'empty' ? 'EMPTY' : r.code === 0 ? 'PASS' : 'FAIL';
  return { state, code: r.code, tail: compress(text, { maxLines: 12, tail: 4 }).join('\n'), spawnError: r.spawnError || (missing ? tv.detail || 'test runner not installed' : null), loadError: LOAD_ERROR.test(text) && !/\b[1-9]\d* (failed|failing)\b|AssertionError|assert(ion)? ?(error|failed)|Expected|expected/.test(text) };
}
// The tests could not even load (import error, missing module, syntax error): red, but not by a failing assertion.
const LOAD_ERROR = /ERROR collecting|ModuleNotFoundError|ImportError|Cannot find module|Test suite failed to run|Failed to load url|Failed to resolve import|SyntaxError|undefined: \w+|cannot find (value|function)|unresolved import/;

const before = await run(wtRoot);
const after = await run(root);
const extra = { base, cmd, tests, source, before, after };
if (before.state === 'TIMEOUT' || after.state === 'TIMEOUT') out(verdict(NOT_RUN, 'timeout', `test run exceeded ${timeoutMs / 1000}s`), extra);
if (before.state === 'ERROR' || after.state === 'ERROR') out(verdict(NOT_RUN, 'no_runner', (after.state === 'ERROR' ? after : before).spawnError || 'runner error'), extra);
if (before.state === 'EMPTY' || after.state === 'EMPTY') out(verdict(NOT_RUN, 'no_tests_changed', 'the runner found no tests in ' + tests.join(', ')), extra);
if (after.state !== 'PASS') out(verdict(FAIL, 'red_after', 'the tests still fail on the new code: the fix is incomplete'), extra);
if (before.state === 'PASS') out(verdict(FAIL, 'green_before', 'the tests already pass on the old code, so they do not catch this bug: make the test reproduce the failure first'), extra);
out(verdict(PASS, null, `red on ${base}, green now (${tests.length} test file${tests.length > 1 ? 's' : ''})${before.loadError ? '; the red run failed while loading (import/module/syntax error), not on an assertion: right for a new API, but for a bug fix check the "before" output' : ''}`), extra);
