#!/usr/bin/env node
// Quality gate: typecheck, lint, test, build, plus project-defined commands.
// JS (npm/pnpm/yarn/bun, including workspaces), Python, Go, Rust, Java/Kotlin (Maven/Gradle), .NET, PHP.
// Usage: node gate.mjs [dir] [--fast] [--only typecheck,test] [--skip build] [--timeout 900] [--json]
// Every step ends PASS, FAIL or NOT_RUN(reason). Only PASS is green:
//   - an empty test suite is NOT_RUN(empty), never PASS (set "allowNoTests": true in config to make it not_applicable)
//   - a missing tool, timeout or crash is NOT_RUN, never PASS
// Exit code: 0 PASS · 1 FAIL · 2 NOT_RUN (nothing verified, or inconclusive). Full logs (redacted) in .ultron/logs/.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, findRoot, readPkg, readText, readConfig, quietEnv, SKIP_DIRS, ultronDir, relPath, secs, pythonBin, isPython,
  writeState, treeFingerprint, NET_HINT, PASS, FAIL, NOT_RUN, verdict, combine, EMPTY_TESTS, TESTS_RAN, fmtVerdict, runAsync, detectPM, pmScript, localBin, writeLog, KIT_VERSION } from './_lib.mjs';
import { planLanguages, workspaceSteps } from './_langs.mjs';
import { squeeze } from './_squeeze.mjs';

const a = parseArgs(process.argv.slice(2), ['verbose', 'fast', 'json']);
const root = path.resolve(a._[0] || findRoot());
const cfg = readConfig(root);
const only = String(a.only || '').split(',').filter(Boolean);
const skip = String(a.skip || '').split(',').filter(Boolean);
const timeoutMs = Number(a.timeout || cfg.gateTimeoutSec || 900) * 1000;
const has = (f) => fs.existsSync(path.join(root, f));
// Network or proxy trouble reaching the outside world. A bare "proxy", "403 Forbidden", ECONNRESET or ETIMEDOUT also
// appears in failing tests of a proxy module, an auth check or a local server: those count only next to an external URL.
const ENV_FAIL = /ENOTFOUND|EAI_AGAIN|getaddrinfo|ERR_TUNNEL|tunneling socket|ERR_PROXY|407 Proxy Authentication|self[- ]signed certificate in certificate chain|CERT_HAS_EXPIRED|UNABLE_TO_VERIFY_LEAF|UNABLE_TO_GET_ISSUER_CERT|Failed to fetch .* from Google Fonts|binaries\.prisma\.sh|(ECONNRESET|ETIMEDOUT|403 Forbidden)[^\n]{0,200}https?:\/\/(?!localhost|127\.|0\.0\.0\.0|\[::1\])[\w-]+\.[\w.-]+|https?:\/\/(?!localhost|127\.|0\.0\.0\.0|\[::1\])[\w-]+\.[\w.-]+[^\n]{0,200}(ECONNRESET|ETIMEDOUT|403 Forbidden)/i;
// Narrow signatures of "the toolchain could not download what it needs": the code was never checked, so NOT_RUN.
const DEP_FETCH = /Could not (transfer|resolve) (artifact|dependencies|host)|PluginResolutionException|Name or service not known|ENOTFOUND|EAI_AGAIN|getaddrinfo|dial tcp: lookup|failed to (download|fetch|get) .*(crate|registry|index|module|package)|unable to access 'https?:|ERR_TUNNEL|Temporary failure in name resolution|Could not GET 'https?:|issue establishing a connection while requesting https?:\/\/fonts\.(googleapis|gstatic)\.com|Failed to fetch .* from Google Fonts/i;
const log = (s) => { if (!a.json) console.log(s); };

// ---------- plan ----------
const steps = []; const notes = []; let pmInfo = null;
const pkg = has('package.json') ? readPkg(root) : null;
if (has('package.json') && !pkg) steps.push({ name: 'package.json', pre: verdict(FAIL, null, 'package.json is not valid JSON') });
if (pkg) {
  pmInfo = detectPM(root);
  const s = pkg.scripts || {};
  const depsMissing = !has('node_modules') && Object.keys({ ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) }).length > 0;
  const run = (n) => pmScript(pmInfo.pm, n);
  const add = (name, cmd, args, extra = {}) => steps.push({ name, cmd, args, ...extra, pre: depsMissing ? verdict(NOT_RUN, 'unavailable', `dependencies not installed (run: node .claude/ultron/q.mjs ${pmInfo.pm} install)`) : null });
  if (s.typecheck) add('typecheck', ...run('typecheck'));
  else if (has('tsconfig.json')) { const tsc = localBin(root, 'typescript', 'tsc'); if (tsc) add('typecheck', process.execPath, [tsc, '--noEmit', '-p', '.']); else if (depsMissing) add('typecheck'); else notes.push('typecheck: tsconfig.json but typescript is not installed'); }
  if (s.lint) add('lint', ...run('lint'));
  if (s.test && !/no test specified/.test(s.test)) add('test', ...run('test'), { test: true });
  if (s.build) add('build', ...run('build'), { slow: true });
  // Monorepo: scripts that only workspaces define run inside each owning workspace.
  const ws = workspaceSteps(root, pkg, pmInfo.pm);
  for (const w of ws.steps) steps.push({ ...w, pre: depsMissing ? verdict(NOT_RUN, 'unavailable', `dependencies not installed (run: node .claude/ultron/q.mjs ${pmInfo.pm} install)`) : null });
  if (ws.dirs.length) notes.push(`workspaces: ${ws.dirs.length} (${ws.steps.length} workspace step(s) for scripts the root does not define)`);
}
if (isPython(root)) {
  const py = pythonBin(root);
  const probe = await runAsync(py, ['-c', 'import importlib.util as u,json;print(json.dumps({m:bool(u.find_spec(m)) for m in ["ruff","mypy","pyright","pytest","coverage"]}))'], { cwd: root, timeoutMs: 30_000 });
  let mods = {}; try { mods = JSON.parse(probe.out.trim().split('\n').pop()); } catch {}
  const pyproject = readText(path.join(root, 'pyproject.toml'));
  const conf = (sec, files) => new RegExp(`\\[tool\\.${sec}`).test(pyproject) || files.some(has) || (sec === 'mypy' && /\[mypy/.test(readText(path.join(root, 'setup.cfg'))));
  // Tests may live inside the package (src/pkg/tests, app/tests/test_x.py): a bounded walk finds them.
  const pyTestFile = (() => { let found = false; const rec = (d, depth) => { if (found || depth > 4) return; let ents = []; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; } for (const e of ents) { if (found) return; if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.') && !/^(site-packages|node_modules|env)$/.test(e.name)) rec(path.join(d, e.name), depth + 1); } else if (/^test_.*\.py$|_test\.py$|^conftest\.py$/.test(e.name)) found = true; } }; rec(root, 0); return found; })();
  const testsExist = has('tests') || has('test') || pyTestFile || /\[tool\.pytest/.test(pyproject) || has('pytest.ini') || /\[(tool:)?pytest\]/.test(readText(path.join(root, 'setup.cfg')) + readText(path.join(root, 'tox.ini')));
  if (probe.spawnError) notes.push(`python: ${probe.spawnError}`);
  if (mods.ruff) steps.push({ name: 'lint', cmd: py, args: ['-m', 'ruff', 'check', '.'] });
  else if (conf('ruff', ['ruff.toml', '.ruff.toml'])) steps.push({ name: 'lint', pre: verdict(NOT_RUN, 'unavailable', 'ruff is configured but not installed in the environment') });
  if (conf('mypy', ['mypy.ini', '.mypy.ini'])) steps.push(mods.mypy ? { name: 'typecheck', cmd: py, args: ['-m', 'mypy', '.'] } : { name: 'typecheck', pre: verdict(NOT_RUN, 'unavailable', 'mypy is configured but not installed') });
  if (conf('pyright', ['pyrightconfig.json'])) steps.push(mods.pyright ? { name: 'typecheck-pyright', cmd: py, args: ['-m', 'pyright'] } : { name: 'typecheck-pyright', pre: verdict(NOT_RUN, 'unavailable', 'pyright is configured but not installed') });
  if (testsExist) {
    if (!mods.pytest) steps.push({ name: 'test', test: true, pre: verdict(NOT_RUN, 'unavailable', 'tests exist but pytest is not installed') });
    else if (mods.coverage && conf('coverage', ['.coveragerc'])) { steps.push({ name: 'test', test: true, cmd: py, args: ['-m', 'coverage', 'run', '-m', 'pytest', '-q', '-p', 'no:cacheprovider'] }); steps.push({ name: 'coverage', cmd: py, args: ['-m', 'coverage', 'report'] }); }
    else steps.push({ name: 'test', test: true, cmd: py, args: ['-m', 'pytest', '-q', '-p', 'no:cacheprovider'] });
  }
}
for (const st of planLanguages(root)) steps.push(st);
for (const c of (cfg.gate && cfg.gate.commands) || []) if (c && c.name && c.run) steps.push({ name: c.name, line: c.run, slow: c.fast === false });
// A polyglot repo with no manifest at the root (backend/ + frontend/): say where the projects are instead of a bare "nothing found".
const MANIFESTS = /^(package\.json|pyproject\.toml|requirements\.txt|setup\.py|go\.mod|Cargo\.toml|pom\.xml|build\.gradle(\.kts)?|composer\.json|.+\.(sln|slnx|csproj|fsproj))$/;
const nested = steps.length ? [] : (() => { try { return fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory() && !SKIP_DIRS.has(e.name) && !e.name.startsWith('.')).filter((e) => { try { return fs.readdirSync(path.join(root, e.name)).some((f) => MANIFESTS.test(f)); } catch { return false; } }).map((e) => e.name).slice(0, 8); } catch { return []; } })();
if (nested.length) notes.push(`no project manifest at the root; projects found in: ${nested.join(', ')} (run: node .claude/ultron/gate.mjs <folder>, or list them in "gate.commands" in .ultron/config.json)`);

// ---------- run ----------
const results = []; const logs = ultronDir(root, 'logs'); const t0 = Date.now();
let typegen = null;
try {
  if (pkg && (pkg.dependencies || {}).next && steps.some((s) => s.name === 'typecheck' && !s.pre) && !skip.includes('typecheck') && (!only.length || only.includes('typecheck'))) {
    fs.rmSync(path.join(root, '.next', 'dev', 'types'), { recursive: true, force: true });
    const nextBin = localBin(root, 'next', 'next');
    typegen = nextBin ? await runAsync(process.execPath, [nextBin, 'typegen'], { cwd: root, env: quietEnv(), timeoutMs: 120_000 }) : { code: null, spawnError: 'next is not installed', out: '' };
    if (typegen.code !== 0) notes.push(`next typegen failed (${typegen.timedOut ? 'timeout' : typegen.spawnError || 'exit ' + typegen.code}): type errors inside .next/ may be stale`);
  }
  let stop = false;
  for (const st of steps) {
    const name = st.name;
    if ((only.length && !only.includes(name)) || skip.includes(name)) { results.push({ name, ...verdict(NOT_RUN, 'skipped', only.length ? '--only' : '--skip') }); continue; }
    if (a.fast && st.slow) { results.push({ name, ...verdict(NOT_RUN, 'skipped', '--fast') }); continue; }
    if (st.pre) { results.push({ name, ...st.pre }); continue; }
    if (!st.cmd && !st.line) { results.push({ name, ...verdict(NOT_RUN, 'unavailable', 'no command') }); continue; }
    if (stop) { results.push({ name, ...verdict(NOT_RUN, 'skipped', 'an earlier step failed') }); continue; }
    if (st.optionalTool) {
      const probe = await runAsync(st.optionalTool.cmd, st.optionalTool.args, { cwd: root, env: quietEnv(), timeoutMs: 60_000 });
      if (probe.spawnError || probe.code !== 0) { results.push({ name, ...verdict(NOT_RUN, 'unavailable', st.optionalTool.why) }); log(`NOT_RUN ${name} (unavailable: ${st.optionalTool.why})`); continue; }
    }
    const r = st.line ? await runAsync(st.line, [], { cwd: st.cwd || root, env: quietEnv(), timeoutMs, shellLine: true }) : await runAsync(st.cmd, st.args, { cwd: st.cwd || root, env: quietEnv(), timeoutMs });
    // Two steps may share a name (JS and Python both define "test"): the second log must not overwrite the first.
    let logFile = path.join(logs, `gate-${name.replace(/[^\w.@-]+/g, "_")}.log`);
    for (let k = 2; results.some((x) => x.log === relPath(root, logFile)); k++) logFile = path.join(logs, `gate-${name.replace(/[^\w.@-]+/g, "_")}-${k}.log`);
    writeLog(logFile, r.out);
    let v;
    if (r.spawnError) v = verdict(NOT_RUN, 'unavailable', r.spawnError);
    else if (r.timedOut) v = verdict(NOT_RUN, 'inconclusive', `timed out after ${Math.round(timeoutMs / 1000)}s (process tree killed)`);
    else if (st.test && ((st.empty && st.empty(r.out)) || ((r.code === 5 || EMPTY_TESTS.test(r.out)) && !TESTS_RAN.test(r.out)))) v = verdict(NOT_RUN, cfg.allowNoTests ? 'not_applicable' : 'empty', 'no tests were found or run');
    else if (r.code === 0) v = verdict(PASS);
    else if ((r.code === 127 || /is not recognized as an internal or external command/.test(r.out)) && r.out.trim().split('\n').length <= 4) { const m = r.out.match(/([\w@./-]+): (?:command )?not found|'([^']+)' is not recognized/); v = verdict(NOT_RUN, 'unavailable', `command not found${m ? ': ' + (m[1] || m[2]) : ''} (install dependencies or the tool)`); }
    else if (r.code === null) v = verdict(NOT_RUN, 'inconclusive', `killed by ${r.signal}`);
    else {
      v = verdict(FAIL, null, `exit ${r.code}`);
      if (name === 'typecheck' && typegen && typegen.code !== 0) {
        const errs = r.out.split('\n').filter((l) => /error TS\d+/.test(l));
        if (errs.length && errs.every((l) => /(^|[\\/])\.next[\\/]/.test(l))) v = verdict(NOT_RUN, 'inconclusive', 'type errors only in stale .next/ types and next typegen failed');
      }
      if (DEP_FETCH.test(r.out) && !/\b[1-9]\d* (passed|failed|passing|failing)\b|Tests run: [1-9]|test result:|^(ok|FAIL)\s/im.test(r.out)) v = { ...verdict(NOT_RUN, 'unavailable', 'dependencies or tools could not be downloaded (network/proxy): the code was not checked'), cause: 'environment' };
      else if (ENV_FAIL.test(r.out)) v.cause = 'environment';
    }
    const row = { name, ...v, ms: r.ms, log: relPath(root, logFile) };
    results.push(row);
    const count = (() => {
      if (v.state !== FAIL) return '';
      if (/typecheck/.test(name)) { const n = (r.out.match(/error TS\d+|: error:/g) || []).length; return n ? ` (${n} errors)` : ''; }
      if (name === 'lint') { const m = r.out.match(/(\d+) problems?|Found (\d+) errors?/); return m ? ` (${m[1] || m[2]} problems)` : ''; }
      if (st.test) { const m = r.out.match(/(\d+) failed/i); return m ? ` (${m[1]} failed)` : ''; }
      return '';
    })();
    // PASS steps are listed once in the summary; only FAIL / NOT_RUN get their own line (--verbose: all).
    if (v.state !== PASS || a.verbose) log(`${v.state === NOT_RUN ? `NOT_RUN ${name} (${v.reason}: ${v.detail})` : `${v.state} ${name}${count}`} ${secs(Date.now() - r.ms)} ${v.state !== PASS ? '· log ' + relPath(process.cwd(), logFile) : ''}`.replace(/ +$/, ''));
    if (v.state === FAIL || (v.state === NOT_RUN && (v.reason === 'inconclusive' || v.cause === 'environment'))) {
      const fam = v.cause === 'environment' ? 'generic' : /typecheck/.test(name) ? 'diag' : name === 'lint' ? 'lint' : st.test ? 'tests' : /build/.test(name) ? 'build' : undefined;
      for (const l of squeeze(r.out, { cwd: root, family: fam, budget: 1800 }).text.split('\n')) log('  ' + l);
      if (v.cause === 'environment') log('  hint: environment failure (network, proxy, certificates, blocked downloads): not a code bug, but the check is still not green');
      if (/fonts\.(googleapis|gstatic)\.com|Google Fonts/.test(r.out)) log('  hint: next/font/google downloads fonts at build time; self-host them (next/font/local, or the "geist" package for Geist): knowledge/stacks/nextjs.md');
      if (name !== 'lint') stop = true; // later steps need a compiling, passing project
    }
  }
} finally {
  const total = steps.length ? combine(results) : nested.length ? verdict(NOT_RUN, 'unavailable', `no checks at the root; run the gate in each project folder: ${nested.join(', ')}`) : verdict(NOT_RUN, 'not_applicable', 'no typecheck/lint/test/build found for any supported ecosystem');
  writeState(root, { lastGate: { at: new Date().toISOString(), kit: KIT_VERSION, verdict: total, steps: results.map(({ name, state, reason, detail, cause, ms }) => ({ name, state, reason, detail, cause, ms })), fast: !!a.fast, pm: pmInfo, notes, fp: total.state === PASS ? treeFingerprint(root) : null, ok: total.state === PASS } });
  for (const r of results) if (r.state === NOT_RUN && !r.ms && (r.reason !== 'skipped' || a.verbose)) log(`NOT_RUN ${r.name} (${r.reason}: ${r.detail})`); // steps that never started (plain skips are in the summary)
  for (const n of notes) log('note: ' + n);
  const passed = results.filter((r) => r.state === PASS).map((r) => r.name), failedS = results.filter((r) => r.state === FAIL).map((r) => r.name);
  const nr = results.filter((r) => r.state === NOT_RUN).map((r) => `${r.name}(${r.reason})`);
  const summary = `gate: ${fmtVerdict(total)}${passed.length ? ' · passed ' + passed.join(', ') : ''}${failedS.length ? ' · failed ' + failedS.join(', ') : ''}${nr.length ? ' · not run: ' + nr.join(', ') : ''}${pmInfo ? ` · ${pmInfo.pm} (${pmInfo.source})` : ''} · ${secs(t0)}`;
  if (a.json) console.log(JSON.stringify({ verdict: total, steps: results, notes, pm: pmInfo }));
  else log(summary);
  process.exitCode = total.state === PASS ? 0 : total.state === FAIL ? 1 : 2;
}
