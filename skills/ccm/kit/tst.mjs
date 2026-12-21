#!/usr/bin/env node
// Fast inner test loop: rerun only what failed last time, or only what the change can affect, and never rerun an
// unchanged tree. Each run prints one verdict line and the squeezed failures (full log on disk), records the failing
// test names, and caches the verdict by working-tree fingerprint. The full suite stays the final proof (gate.mjs).
// Usage: node tst.mjs [dir] [--failed] [--affected] [--fresh] [--cmd "<test command>"] [--timeout 600] [--json]
//   (no flag)   the whole suite                --failed    only the tests that failed in the last run
//   --affected  only tests the uncommitted change can reach (vitest --changed, jest --findRelatedTests, Go packages,
//               test files named after changed sources); falls back to the whole suite when it cannot tell
//   --fresh     ignore the cache (flaky or environment-dependent suites)
// Verdict: PASS · FAIL · NOT_RUN(no_runner | nothing_failed | timeout | empty | unavailable | inconclusive). A cached verdict
// says so and when it was made; NOT_RUN is never cached.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { parseArgs, findRoot, runAsync, runSync, readPkg, ultronDir, relPath, detectTestCmd, testEnv, treeFingerprint, secs, writeLog, testRunVerdict } from './_lib.mjs';
import { squeeze } from './_squeeze.mjs';
import { failingNames } from './flaky.mjs';

const a = parseArgs(process.argv.slice(2), ['json', 'failed', 'affected', 'fresh']);
const root = path.resolve(a._[0] || findRoot());
const say = (s) => { if (!a.json) console.log(s); };
const done = (o, code) => { if (a.json) console.log(JSON.stringify(o)); process.exit(code); };
const base = a.cmd ? String(a.cmd) : detectTestCmd(root);
if (!base) { say('tst: NOT_RUN(no_runner) · no test script, pytest, Go, Cargo, Maven, Gradle, .NET or PHPUnit project found; pass --cmd "<test command>"'); done({ verdict: { state: 'NOT_RUN', reason: 'no_runner' } }, 2); }

// Which runner is behind the command (an npm script is resolved through package.json).
const pkg = readPkg(root) || {};
const script = /^(npm|pnpm|yarn|bun)\b/.test(base) && pkg.scripts ? String(pkg.scripts.test || '') : '';
const body = `${base} ${script}`;
const runner = /\bvitest\b/.test(body) ? 'vitest' : /\bjest\b/.test(body) ? 'jest' : /\bmocha\b/.test(body) ? 'mocha'
  : /node\s+(--\S+\s+)*--test\b/.test(body) ? 'node' : /\bpytest\b/.test(body) ? 'pytest' : /^go test/.test(base) ? 'go'
  : /^cargo test/.test(base) ? 'cargo' : 'other';
const viaPm = !!script;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
const extra = (args) => (viaPm ? `${base} -- ${args}` : `${base} ${args}`);
const stateFile = path.join(ultronDir(root), 'last-failed.json');
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

function changedFiles() {
  const d = runSync('git', ['diff', '--name-only', 'HEAD'], { cwd: root });
  const u = runSync('git', ['ls-files', '--others', '--exclude-standard'], { cwd: root });
  if (d.status !== 0) return null;
  return [...new Set([...d.stdout.split('\n'), ...u.stdout.split('\n')].map((s) => s.trim()).filter(Boolean))].filter((f) => !f.startsWith('.ultron/'));
}
function relatedTests(changed) {
  // Test files touched directly, plus test files named after a changed source (foo.ts -> foo.test.ts, test_foo.py).
  const isTest = (f) => /(\.|_)(test|spec)\.[cm]?[jt]sx?$|(^|\/)test_[^/]+\.py$|_test\.py$|(^|\/)(__tests__|tests?)\//.test(f);
  const out = new Set(changed.filter(isTest));
  const stems = changed.filter((f) => !isTest(f)).map((f) => path.basename(f).replace(/\.[^.]+$/, '')).filter((s) => s.length > 2 && s !== 'index');
  if (stems.length) {
    const all = runSync('git', ['ls-files'], { cwd: root }).stdout.split('\n').filter(isTest);
    const res = stems.map((s) => new RegExp(`(^|[._-])${esc(s)}([._-]|$)`));
    for (const t of all) { const b = path.basename(t); if (res.some((re) => re.test(b))) out.add(t); }
  }
  return [...out].filter((f) => fs.existsSync(path.join(root, f)));
}

// Build the command for this run.
let cmd = base; let scope = 'all';
if (a.failed) {
  const last = readJson(stateFile);
  if (!last || !last.names || !last.names.length) { say('tst: NOT_RUN(nothing_failed) · no recorded failures; run the suite first'); done({ verdict: { state: 'NOT_RUN', reason: 'nothing_failed' } }, 2); }
  const leaf = [...new Set(last.names.map((n) => String(n).split(/\s+>\s+|::/).pop().trim()).filter(Boolean))].slice(0, 40);
  const pat = leaf.map(esc).join('|');
  scope = `failed (${leaf.length})`;
  if (runner === 'vitest' || runner === 'jest') cmd = extra(`-t ${q(pat)}`);
  else if (runner === 'node') cmd = extra(`--test-name-pattern=${q(pat)}`);
  else if (runner === 'mocha') cmd = extra(`--grep ${q(pat)}`);
  else if (runner === 'pytest') cmd = `${base} --lf`;
  else if (runner === 'go') cmd = `${base} -run ${q(`^(${leaf.map((n) => esc(n.split('/')[0])).join('|')})$`)}`;
  else { scope = 'all (this runner cannot filter by name)'; }
} else if (a.affected) {
  const ch = changedFiles();
  if (!ch) scope = 'all (not a git repository)';
  else if (!ch.length) { say('tst: NOT_RUN(no_changes) · nothing uncommitted; the last full run stands'); done({ verdict: { state: 'NOT_RUN', reason: 'no_changes' } }, 2); }
  else if (ch.some((f) => /(^|\/)(package\.json|.*lock.*|vite(st)?\.config\.\w+|jest\.config\.\w+|pyproject\.toml|setup\.cfg|conftest\.py|go\.mod|go\.sum|tsconfig[^/]*\.json)$/.test(f))) scope = 'all (a config or lockfile changed)';
  else if (runner === 'vitest') { cmd = extra('--changed HEAD'); scope = 'affected (vitest module graph)'; }
  else if (runner === 'jest') { const src = ch.filter((f) => /\.[cm]?[jt]sx?$/.test(f)); if (src.length) { cmd = extra(`--findRelatedTests ${src.map(q).join(' ')}`); scope = `affected (${src.length} changed files)`; } }
  else if (runner === 'go') { const pk = [...new Set(ch.filter((f) => f.endsWith('.go')).map((f) => './' + (path.dirname(f) === '.' ? '' : path.dirname(f))))]; if (pk.length) { cmd = `go test ${pk.map((p) => p === './' ? '.' : p).join(' ')}`; scope = `affected (${pk.length} packages)`; } }
  else if (['pytest', 'node', 'mocha'].includes(runner)) {
    const t = relatedTests(ch);
    if (t.length) { cmd = runner === 'pytest' ? `${base} ${t.map(q).join(' ')}` : runner === 'node' ? `node --test ${t.map(q).join(' ')}` : extra(t.map(q).join(' ')); scope = `affected (${t.length} test files)`; }
    else scope = 'all (no test file maps to the change)';
  }
}

// Cache: the same command on the same tree gives the same verdict (unless --fresh). Installed dependencies are
// git-ignored, so their folders' timestamps join the key: a FAIL from missing modules is not replayed after an install.
const fp = treeFingerprint(root);
const deps = ['node_modules', 'node_modules/.package-lock.json', 'node_modules/.modules.yaml', '.venv', 'venv', 'vendor'].map((f) => { try { return Math.round(fs.statSync(path.join(root, f)).mtimeMs); } catch { return 0; } }).join(',');
const key = fp ? crypto.createHash('sha1').update(`${cmd}\n${fp}\n${process.version}\n${deps}`).digest('hex').slice(0, 16) : null;
const cacheFile = path.join(ultronDir(root), 'tst-cache.json');
const cache = readJson(cacheFile) || {};
if (key && !a.fresh && cache[key]) {
  const c = cache[key];
  say(`${c.line} · cached: no file changed since ${new Date(c.at).toLocaleTimeString()} (--fresh to rerun)`);
  for (const l of c.detail || []) say('  ' + l);
  done({ verdict: { state: c.state }, cached: true, scope: c.scope, cmd, failing: c.failing || [] }, c.state === 'PASS' ? 0 : 1);
}

const t0 = Date.now();
const timeoutMs = Number(a.timeout || 600) * 1000;
const r = await runAsync(cmd, [], { cwd: root, env: testEnv(), timeoutMs, shellLine: true });
const log = r.out || '';
const logFile = path.join(ultronDir(root, 'logs'), 'tst.log');
writeLog(logFile, log);
if (r.timedOut) { say(`tst: NOT_RUN(timeout) after ${secs(t0)} · ${scope} · log ${relPath(process.cwd(), logFile)}`); done({ verdict: { state: 'NOT_RUN', reason: 'timeout' }, scope, cmd }, 2); }
const sq = squeeze(log, { cmd, cwd: root }).text.split('\n');
const sum = sq.find((l) => l.startsWith('tests: ')) || '';
// A missing runner, a crash or a run that found no tests is NOT_RUN, never PASS and never a code FAIL; it is not cached.
const tv = testRunVerdict(r);
if (tv.state === 'NOT_RUN') {
  say(`tst: NOT_RUN(${tv.reason}) · ${scope} · ${tv.detail}${tv.reason === 'empty' && scope !== 'all' ? ' (the filter matched no test: run the whole suite)' : ''} · ${secs(t0)} · log ${relPath(process.cwd(), logFile)}`);
  for (const l of sq.slice(0, 12)) say('  ' + l);
  done({ verdict: { state: 'NOT_RUN', reason: tv.reason }, scope, cmd }, 2);
}
const state = tv.state;
const failing = state === 'FAIL' ? failingNames(log) : [];
// Remember failures for --failed; a green full or failed-only run clears them.
if (state === 'FAIL' && failing.length) fs.writeFileSync(stateFile, JSON.stringify({ at: Date.now(), cmd: base, names: failing }));
else if (state === 'PASS' && (a.failed || scope === 'all')) { try { fs.rmSync(stateFile); } catch {} }
const line = `tst: ${state} · ${scope}${sum ? ' · ' + sum : ''} · ${secs(t0)} · log ${relPath(process.cwd(), logFile)}`;
const detail = state === 'FAIL' ? sq.slice(0, 40) : [];
if (key) { const keep = Object.entries(cache).sort((x, y) => y[1].at - x[1].at).slice(0, 19); fs.writeFileSync(cacheFile, JSON.stringify(Object.fromEntries([...keep, [key, { at: Date.now(), state, line, detail, scope, failing }]]))); }
say(line); for (const l of detail) say('  ' + l);
if (state === 'FAIL' && failing.length) say(`  ${failing.length} failing test(s) recorded: rerun just them with tst.mjs --failed`);
if (state === 'PASS' && scope !== 'all') say('  Inner-loop verdict only: run the whole suite (tst.mjs or gate.mjs) before calling the work done.');
done({ verdict: { state }, scope, cmd, failing, ms: Date.now() - t0 }, state === 'PASS' ? 0 : 1);
