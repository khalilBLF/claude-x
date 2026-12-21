// Gate planners for ecosystems beyond JS/Python, and JS workspace (monorepo) coverage.
// Each step: { name, cmd, args, test?, slow?, empty?(out) -> bool, pre? } — the same shape gate.mjs runs.
// Missing toolchains end NOT_RUN(unavailable) via the spawn error; empty test suites end NOT_RUN(empty) via empty().
import fs from 'node:fs';
import path from 'node:path';
import { IS_WIN, SKIP_DIRS, readJsonc, readText, verdict, NOT_RUN, pmScript } from './_lib.mjs';

const exists = (root, f) => fs.existsSync(path.join(root, f));
const listRoot = (root) => { try { return fs.readdirSync(root); } catch { return []; } };

// ---------- Go ----------
function goSteps(root) {
  if (!exists(root, 'go.mod')) return [];
  // "no test files" for every package and no ok/FAIL line = nothing was tested.
  const empty = (out) => /no test files/.test(out) && !/^(ok|FAIL|---)\s/m.test(out);
  return [
    { name: 'go-vet', cmd: 'go', args: ['vet', './...'] },
    { name: 'go-build', cmd: 'go', args: ['build', './...'] },
    { name: 'go-test', cmd: 'go', args: ['test', './...'], test: true, empty },
  ];
}

// ---------- Rust ----------
function rustSteps(root) {
  if (!exists(root, 'Cargo.toml')) return [];
  const empty = (out) => /running 0 tests/.test(out) && !/running [1-9]\d* tests?/.test(out);
  return [
    { name: 'rust-check', cmd: 'cargo', args: ['check', '--all-targets', '--quiet'] },
    { name: 'rust-clippy', cmd: 'cargo', args: ['clippy', '--all-targets', '--quiet'], optionalTool: { cmd: 'cargo', args: ['clippy', '--version'], why: 'clippy is not installed (rustup component add clippy)' } },
    { name: 'rust-test', cmd: 'cargo', args: ['test', '--quiet'], test: true, empty },
  ];
}

// ---------- JVM (Maven / Gradle) ----------
function jvmSteps(root) {
  // The project's wrapper first. A wrapper that lost its execute bit (zip download, Windows checkout) runs through sh.
  const wrapper = (unix, win, tool, args) => {
    if (IS_WIN) return exists(root, win) ? [path.join(root, win), args] : [tool, args];
    if (!exists(root, unix)) return [tool, args];
    const w = path.join(root, unix); try { fs.accessSync(w, fs.constants.X_OK); return [w, args]; } catch { return ['sh', [w, ...args]]; }
  };
  if (exists(root, 'pom.xml')) {
    const empty = (out) => /No tests to run|Tests run: 0, Failures: 0/.test(out) && !/Tests run: [1-9]/.test(out);
    // No -q: it hides surefire's "Tests run:" / "No tests to run." lines, and an empty suite would pass silently.
    const [cmd, args] = wrapper('mvnw', 'mvnw.cmd', 'mvn', ['-B', 'test']);
    return [{ name: 'java-test', cmd, args, test: true, empty }];
  }
  if (['build.gradle', 'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts'].some((f) => exists(root, f))) {
    const empty = (out) => /:test NO-SOURCE/.test(out) && !/:test\s*$/m.test(out);
    const [cmd, args] = wrapper('gradlew', 'gradlew.bat', 'gradle', ['test', '--console=plain']);
    return [{ name: 'java-test', cmd, args, test: true, empty }];
  }
  return [];
}

// ---------- .NET ----------
function dotnetSteps(root) {
  // A solution covers every project (test projects included); a lone .csproj at the root next to it would skip them.
  const cands = listRoot(root).filter((f) => /\.(sln|slnx|csproj|fsproj|vbproj)$/.test(f)).sort();
  const proj = cands.find((f) => /\.slnx?$/.test(f)) || cands[0];
  if (!proj) return [];
  const empty = (out) => /No test is available|No test source files were specified/.test(out) && !/Passed!|Failed!|Total tests: [1-9]/.test(out);
  return [
    { name: 'dotnet-build', cmd: 'dotnet', args: ['build', proj, '--nologo', '-v', 'q'] },
    { name: 'dotnet-test', cmd: 'dotnet', args: ['test', proj, '--nologo', '-v', 'q', '--no-build'], test: true, empty },
  ];
}

// ---------- PHP ----------
function phpFiles(root, cap = 400) {
  const out = [];
  const walk = (d) => {
    if (out.length >= cap) return;
    let ents = []; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (out.length >= cap) return;
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name) && e.name !== 'vendor' && !e.name.startsWith('.')) walk(path.join(d, e.name)); }
      else if (e.name.endsWith('.php')) out.push(path.relative(root, path.join(d, e.name)));
    }
  };
  walk(root);
  return out;
}
function phpSteps(root) {
  if (!exists(root, 'composer.json') && !listRoot(root).some((f) => f.endsWith('.php'))) return [];
  const steps = [];
  const files = phpFiles(root);
  // php -l takes one file; a tiny driver keeps it one step with one log.
  if (files.length) steps.push({ name: 'php-lint', cmd: 'php', args: ['-r', 'foreach (array_slice($argv, 1) as $f) { $o = []; $c = 0; exec("php -l " . escapeshellarg($f) . " 2>&1", $o, $c); if ($c !== 0) { echo implode("\\n", $o), "\\n"; $bad = true; } } exit(isset($bad) ? 1 : 0);', '--', ...files] });
  const composer = readJsonc(path.join(root, 'composer.json')) || {};
  const deps = Object.keys({ ...(composer.require || {}), ...(composer['require-dev'] || {}) }).filter((d) => d !== 'php' && !d.startsWith('ext-'));
  const vendorMissing = deps.length > 0 && !exists(root, 'vendor');
  const pre = vendorMissing ? verdict(NOT_RUN, 'unavailable', 'composer dependencies not installed (run: node .claude/ultron/q.mjs composer install)') : null;
  const bin = (n) => path.join(root, 'vendor', 'bin', IS_WIN ? `${n}.bat` : n);
  if (exists(root, 'phpstan.neon') || exists(root, 'phpstan.neon.dist') || deps.includes('phpstan/phpstan')) steps.push({ name: 'php-stan', cmd: bin('phpstan'), args: ['analyse', '--no-progress', '--no-interaction'], pre });
  const hasPhpunit = deps.includes('phpunit/phpunit') || exists(root, 'phpunit.xml') || exists(root, 'phpunit.xml.dist');
  if (hasPhpunit) steps.push({ name: 'php-test', cmd: bin('phpunit'), args: ['--colors=never'], test: true, pre, empty: (out) => /No tests executed/.test(out) });
  else if (composer.scripts && composer.scripts.test) steps.push({ name: 'php-test', cmd: 'composer', args: ['run-script', 'test', '--no-interaction'], test: true, pre });
  return steps;
}

export function planLanguages(root) {
  return [...goSteps(root), ...rustSteps(root), ...jvmSteps(root), ...dotnetSteps(root), ...phpSteps(root)];
}

// ---------- JS workspaces (npm / yarn / pnpm / bun monorepos) ----------
export function workspaceDirs(root, pkg) {
  let patterns = [];
  if (pkg && Array.isArray(pkg.workspaces)) patterns = pkg.workspaces;
  else if (pkg && pkg.workspaces && Array.isArray(pkg.workspaces.packages)) patterns = pkg.workspaces.packages;
  const pnpm = readText(path.join(root, 'pnpm-workspace.yaml'));
  if (pnpm) {
    const block = pnpm.split(/\r?\n/); let inPk = false;
    for (const l of block) {
      if (/^packages:\s*$/.test(l)) { inPk = true; continue; }
      if (inPk) { const m = l.match(/^\s*-\s*['"]?([^'"#]+?)['"]?\s*$/); if (m) patterns.push(m[1]); else if (/^\S/.test(l)) inPk = false; }
    }
  }
  const dirs = new Set();
  for (const p of patterns) {
    if (typeof p !== 'string' || p.startsWith('!')) continue;
    const clean = p.replace(/\/+$/, '');
    if (/\*\*/.test(clean)) { // nested: one level below the base, then one more
      const base = clean.split('/**')[0];
      for (const a of safeDirs(path.join(root, base))) { dirs.add(path.join(base, a)); for (const b of safeDirs(path.join(root, base, a))) dirs.add(path.join(base, a, b)); }
    } else if (clean.endsWith('/*')) { const base = clean.slice(0, -2); for (const d of safeDirs(path.join(root, base))) dirs.add(path.join(base, d)); }
    else dirs.add(clean);
  }
  return [...dirs].filter((d) => fs.existsSync(path.join(root, d, 'package.json'))).sort();
}
function safeDirs(d) { try { return fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory() && !SKIP_DIRS.has(e.name) && !e.name.startsWith('.')).map((e) => e.name); } catch { return []; } }

// For each standard script missing at the root but defined in workspaces, one step per owning workspace
// (run with the project's package manager inside that folder: works for npm, yarn 1 and berry, pnpm, bun).
export function workspaceSteps(root, pkg, pm) {
  const dirs = workspaceDirs(root, pkg);
  if (!dirs.length) return { steps: [], dirs };
  const rootScripts = (pkg && pkg.scripts) || {};
  const steps = [];
  for (const name of ['typecheck', 'lint', 'test', 'build']) {
    if (rootScripts[name]) continue;
    for (const d of dirs) {
      const p = readJsonc(path.join(root, d, 'package.json')) || {};
      if (!p.scripts || !p.scripts[name] || /no test specified/.test(p.scripts[name])) continue;
      const [cmd, args] = pmScript(pm, name);
      steps.push({ name: `${name}@${d.split(path.sep).join('/')}`, cmd, args, cwd: path.join(root, d), test: name === 'test', slow: name === 'build' });
    }
  }
  return { steps, dirs };
}
