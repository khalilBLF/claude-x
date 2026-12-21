#!/usr/bin/env node
// Environment doctor: which ultron checks can actually run on this machine, before you rely on them.
// Usage: node doctor.mjs [dir] [--json] [--no-browser] [--no-network]
// Each capability is PASS (available), FAIL (present but broken) or NOT_RUN(reason). Nothing is installed or changed.
// Exit 0 when the essentials (node >= 20) pass; 1 when an essential fails; 2 when an optional capability is NOT_RUN or FAIL.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { findRoot, runSync, parseArgs, readPkg, isPython, pythonBin, detectPM, launchBrowser, PASS, FAIL, NOT_RUN, verdict, fmtVerdict, KIT_VERSION } from './_lib.mjs';

const a = parseArgs(process.argv.slice(2), ['json', 'no-browser', 'no-network']);
const root = findRoot(a._[0] ? path.resolve(a._[0]) : process.cwd());
const rows = [];
const add = (name, v, essential = false) => rows.push({ name, essential, ...v });
const ver = (cmd, args = ['--version']) => { const r = runSync(cmd, args, { timeout: 10_000 }); return r.status === 0 ? String(r.stdout || r.stderr).trim().split('\n')[0] : null; };

// 1. Node (essential: every tool is a Node script)
const nodeMajor = parseInt(process.versions.node, 10);
add('node', nodeMajor >= 20 ? verdict(PASS, null, `v${process.versions.node}`) : verdict(FAIL, null, `v${process.versions.node}: ultron needs Node >= 20`), true);

// 2. git (baseline, STALE detection, diffs for review)
const gitV = ver('git');
if (!gitV) add('git', verdict(NOT_RUN, 'unavailable', 'git not found: no baseline diff, STALE detection or reviewer diff'));
else {
  const inside = runSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: root, timeout: 10_000 });
  add('git', verdict(PASS, null, `${gitV.replace(/^git version /, 'v')}${inside.status === 0 ? ' · repository' : ' · not a repository (init it for baselines and diffs)'}`));
}

// 3. Package managers for this project
const pkg = readPkg(root);
if (pkg) {
  const { pm, source } = detectPM(root);
  const pmV = ver(pm);
  add(`package manager (${pm})`, pmV ? verdict(PASS, null, `${pm} ${pmV} · from ${source}`) : verdict(NOT_RUN, 'unavailable', `${pm} not found (from ${source}): gate cannot run project scripts`));
  const declared = Object.keys({ ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) }).length;
  add('dependencies installed', !declared ? verdict(NOT_RUN, 'not_applicable', 'no dependencies declared')
    : fs.existsSync(path.join(root, 'node_modules')) ? verdict(PASS, null, `node_modules present (${declared} declared)`) : verdict(NOT_RUN, 'unavailable', 'node_modules missing: install with q.mjs before gate'));
}
if (isPython(root)) {
  const py = pythonBin(root); const pyV = ver(py);
  add('python', pyV ? verdict(PASS, null, `${pyV} (${path.relative(root, py) || py})`) : verdict(NOT_RUN, 'unavailable', `${py} not found`));
  for (const tool of ['pytest', 'ruff']) {
    const r = runSync(py, ['-m', tool, '--version'], { timeout: 15_000 });
    add(`python ${tool}`, r.status === 0 ? verdict(PASS, null, String(r.stdout).trim().split('\n')[0]) : verdict(NOT_RUN, 'unavailable', `${tool} not installed for ${py}`));
  }
}
// Other ecosystems the gate supports: report the toolchain only when the project uses it.
const has = (f) => fs.existsSync(path.join(root, f));
const rootFiles = (() => { try { return fs.readdirSync(root); } catch { return []; } })();
// The project's wrapper (mvnw, gradlew) when present, through sh if it lost its execute bit, as gate.mjs runs it.
const wrap = (unix, win, tool, args) => {
  if (process.platform === 'win32') return has(win) ? [win, path.join(root, win), args] : [tool, tool, args];
  if (!has(unix)) return [tool, tool, args];
  const w = path.join(root, unix); try { fs.accessSync(w, fs.constants.X_OK); return [unix, w, args]; } catch { return [unix, 'sh', [w, ...args]]; }
};
const eco = [
  [has('go.mod'), 'go', 'go', ['version']],
  [has('Cargo.toml'), 'cargo', 'cargo', ['--version']],
  [has('pom.xml'), ...wrap('mvnw', 'mvnw.cmd', 'mvn', ['-v'])],
  [['build.gradle', 'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts'].some(has), ...wrap('gradlew', 'gradlew.bat', 'gradle', ['--version'])],
  [rootFiles.some((f) => /\.(sln|slnx|csproj|fsproj|vbproj)$/.test(f)), 'dotnet', 'dotnet', ['--version']],
  [has('composer.json') || rootFiles.some((f) => f.endsWith('.php')), 'php', 'php', ['--version']],
];
// Gradle and Maven print their banner first: report the line that names the version.
for (const [used, label, bin, args] of eco) if (used) { const r = runSync(bin, args, { timeout: 20_000 }); const txt = r.status === 0 ? String(r.stdout || r.stderr).replace(/^Picked up JAVA_TOOL_OPTIONS.*$/m, '').trim() : ''; const v = txt.split('\n').find((l) => /\d+\.\d+/.test(l)) || txt.split('\n')[0]; add(`toolchain ${label}`, r.status === 0 ? verdict(PASS, null, (v || 'present').trim().slice(0, 80)) : verdict(NOT_RUN, 'unavailable', r.error && r.error.code === 'ETIMEDOUT' ? `${label} did not answer within 20s (a wrapper may be downloading its distribution): gate steps for it may be slow or NOT_RUN` : `${label} not found or not working${r.error ? ` (${r.error.code || r.error.message})` : ''}: gate steps for it will be NOT_RUN`)); }
if (has('app.json') || has('app.config.ts') || has('app.config.js') || has('.maestro')) { const m = ver('maestro', ['--version']); add('maestro (mobile.mjs)', m ? verdict(PASS, null, m) : verdict(NOT_RUN, 'unavailable', 'Maestro CLI not installed: mobile flows are generated but not run')); }
{ const sc = ['gitleaks', 'semgrep', 'osv-scanner'].filter((b) => runSync(b, [b === 'gitleaks' ? 'version' : '--version'], { timeout: 10_000 }).status === 0);
  add('external scanners (preflight)', sc.length ? verdict(PASS, null, sc.join(', ')) : verdict(NOT_RUN, 'not_applicable', 'none installed (optional: gitleaks, semgrep, osv-scanner)')); }
if (!pkg && !isPython(root) && !eco.some(([u]) => u)) add('project type', verdict(NOT_RUN, 'not_applicable', 'no project manifest here (package.json, pyproject, go.mod, Cargo.toml, pom.xml, gradle, .csproj, composer.json) (new project, or run doctor in the project folder)'));

// 4. Browser for flow, smoke --browser, ud-check (optional but central to UI evidence)
if (a['no-browser']) add('browser (Playwright + Chromium)', verdict(NOT_RUN, 'skipped', '--no-browser'));
else {
  const t0 = Date.now();
  const b = await launchBrowser(root).catch((e) => ({ why: e.message }));
  if (b.browser) { const v = b.browser.version(); await b.browser.close().catch(() => {}); add('browser (Playwright + Chromium)', verdict(PASS, null, `Chromium ${v} launched in ${((Date.now() - t0) / 1000).toFixed(1)}s`)); }
  else add('browser (Playwright + Chromium)', verdict(NOT_RUN, 'unavailable', String(b.why || 'unknown').slice(0, 200)));
}

// 5. axe-core for design/scripts/ud-axe.mjs (optional)
{
  const bases = [path.join(root, 'package.json'), ...[process.env.ULTRON_MODULES_DIR, ...String(process.env.NODE_PATH || '').split(path.delimiter)].filter((d) => d && d.trim()).map((d) => path.join(path.resolve(d.trim()), 'noop.js'))];
  const g = runSync('npm', ['root', '-g'], { timeout: 10_000 }); if (g.status === 0 && g.stdout.trim()) bases.push(path.join(g.stdout.trim(), 'noop.js'));
  let found = null;
  for (const base of bases) { try { found = createRequire(base).resolve('axe-core'); break; } catch { /* next base */ } }
  add('axe-core (ud-axe)', found ? verdict(PASS, null, path.dirname(found)) : verdict(NOT_RUN, 'unavailable', 'not installed (optional): npm i -D axe-core in the project'));
}

// 6. Network to the npm registry (pkg checks, installs)
if (a['no-network']) add('npm registry', verdict(NOT_RUN, 'skipped', '--no-network'));
else {
  const url = (process.env.ULTRON_REGISTRY_NPM || 'https://registry.npmjs.org/').replace(/\/?$/, '/') + 'react';
  try {
    const r = await fetch(url, { method: 'GET', headers: { accept: 'application/vnd.npm.install-v1+json' }, signal: AbortSignal.timeout(8000) });
    add('npm registry', r.ok ? verdict(PASS, null, `reachable (${r.status})`) : verdict(FAIL, null, `HTTP ${r.status} from ${new URL(url).host}${r.status === 403 || r.status === 407 ? ' (proxy policy: report it, do not retry)' : ''}`));
  } catch (e) { add('npm registry', verdict(NOT_RUN, 'unavailable', `unreachable: ${String(e.cause?.code || e.message).slice(0, 80)} (pkg checks report NOT verified)`)); }
}

// 7. Harness state in this project
const kitHere = fs.existsSync(path.join(root, '.claude', 'ultron', 'VERSION'));
const instV = kitHere ? fs.readFileSync(path.join(root, '.claude', 'ultron', 'VERSION'), 'utf8').trim().replace(/^(?:ultron-max|ccm|cx) kit /, '') : null;
add('ultron harness', !kitHere ? verdict(NOT_RUN, 'not_applicable', 'not installed in this project (init.mjs when you will change code)')
  : instV === KIT_VERSION ? verdict(PASS, null, `kit ${instV}`) : verdict(PASS, null, `kit ${instV} installed; skill is ${KIT_VERSION}: run init.mjs . --update`));

// Sandbox hint (cloud sessions): proxies and preinstalled browsers change what is possible
const env = [];
if (process.env.HTTPS_PROXY || process.env.https_proxy) env.push('HTTPS proxy set');
if (process.env.PLAYWRIGHT_BROWSERS_PATH) env.push(`browsers at ${process.env.PLAYWRIGHT_BROWSERS_PATH}`);
if (process.env.CI) env.push('CI');

const essentialFail = rows.some((r) => r.essential && r.state !== PASS);
const optionalGap = rows.some((r) => !r.essential && (r.state === FAIL || (r.state === NOT_RUN && !['not_applicable', 'skipped'].includes(r.reason))));
const code = essentialFail ? 1 : optionalGap ? 2 : 0;
if (a.json) console.log(JSON.stringify({ root, kit: KIT_VERSION, env, checks: rows, exit: code }, null, 1));
else {
  console.log(`ULTRON doctor · ${root}${env.length ? ` · ${env.join(', ')}` : ''}`);
  for (const r of rows) console.log(`${fmtVerdict(r).padEnd(26)} ${r.name}${r.detail ? `: ${r.detail}` : ''}`);
  console.log(`doctor: ${code === 0 ? 'everything available' : code === 1 ? 'an essential capability is missing' : 'some checks will report NOT_RUN here (see above); that is not a code failure'}`);
}
process.exit(code);
