// ultron kit: shared helpers. Node >= 18, zero dependencies.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { spawn, spawnSync } from 'node:child_process';
import { createHash as _createHash } from 'node:crypto';
import { redactText } from './_secrets.mjs';

export const IS_WIN = process.platform === 'win32';
export const SKIP_DIRS = new Set(['node_modules', '.git', '.next', 'dist', 'build', 'out', '.checkpoints', 'coverage',
  '.turbo', '.expo', '.cache', '.ultron', '__pycache__', '.venv', 'venv', '.vercel', '.svelte-kit', '.output', 'target',
  '.pytest_cache', '.mypy_cache', '.ruff_cache', 'ios', 'android', '.gradle', 'Pods', '.claude', '.idea', '.vscode']);

// ---------- environment & processes ----------
export function quietEnv(extra = {}) {
  return {
    ...process.env, CI: '1', FORCE_COLOR: '0', NO_COLOR: '1', NEXT_TELEMETRY_DISABLED: '1', PYTHONUNBUFFERED: '1',
    npm_config_fund: 'false', npm_config_audit: 'false', npm_config_update_notifier: 'false',
    npm_config_progress: 'false', npm_config_loglevel: process.env.npm_config_loglevel || 'warn', ...extra,
  };
}
export function shQuote(a) {
  if (a === '') return IS_WIN ? '""' : "''";
  // A backslash is a path separator on Windows but an escape in a POSIX shell (a\b would reach the program as ab).
  if (IS_WIN ? /^[\w@%+=:,./\\-]+$/.test(a) : /^[\w@%+=:,./-]+$/.test(a)) return a;
  return IS_WIN ? '"' + a.replace(/"/g, '\\"') + '"' : "'" + a.replace(/'/g, "'\\''") + "'";
}
export function spawnCmd(cmd, args, opts = {}) {
  if (IS_WIN) return spawn([cmd, ...args].map(shQuote).join(' '), { ...opts, shell: true, windowsHide: true });
  return spawn(cmd, args, { ...opts, shell: false });
}
export function spawnShell(line, opts = {}) {
  return spawn(line, { ...opts, shell: true, windowsHide: true, detached: !IS_WIN && opts.detached });
}
export function runSync(cmd, args, opts = {}) {
  const o = { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true, ...opts };
  if (IS_WIN) return spawnSync([cmd, ...args].map(shQuote).join(' '), { ...o, shell: true });
  return spawnSync(cmd, args, o);
}
export function killTree(child) {
  if (!child || child.exitCode !== null) return;
  try {
    if (IS_WIN) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
    else process.kill(-child.pid, 'SIGTERM');
  } catch { try { child.kill('SIGKILL'); } catch {} }
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const freePort = () => new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });

// ---------- project files ----------
export function ultronDir(root, sub = '') {
  const base = path.join(root, '.ultron');
  const d = sub ? path.join(base, sub) : base;
  fs.mkdirSync(d, { recursive: true });
  const gi = path.join(base, '.gitignore');
  if (!fs.existsSync(gi)) fs.writeFileSync(gi, '*\n');
  return d;
}
export const relPath = (root, p) => path.relative(root, p).replace(/\\/g, '/') || '.';
export const slug = (s) => redactText(String(s)).replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').slice(0, 40).toLowerCase() || 'cmd';
export function readJsonc(file) {
  try {
    // Comments, then trailing commas, each outside strings ("a, }" inside a value stays as written).
    const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
      .replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m, s) => s || '')
      .replace(/("(?:\\.|[^"\\])*")|,(\s*[}\]])/g, (m, s, c) => s || c);
    return JSON.parse(raw);
  } catch { return null; }
}
export const readPkg = (root) => readJsonc(path.join(root, 'package.json'));
export function readText(file) { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } }
// include: SKIP_DIRS names to walk anyway (probe.mjs walks .claude for settings and hooks); skipRel: relative dirs to skip.
export function walk(root, onFile, { maxSize = 400_000, include = null, skipRel = [] } = {}) {
  (function rec(d) {
    let ents; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (SKIP_DIRS.has(e.name) && !(include && include.has(e.name))) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (skipRel.length && skipRel.includes(relPath(root, p))) continue; rec(p); continue; }
      if (!e.isFile()) continue;
      let st; try { st = fs.statSync(p); } catch { continue; }
      if (st.size > maxSize) continue;
      onFile(p, relPath(root, p), st);
    }
  })(root);
}
// Find the project root: nearest folder with package.json, pyproject.toml, requirements.txt or .git.
const ROOT_MARKERS = ['package.json', 'pyproject.toml', 'requirements.txt', 'go.mod', 'Cargo.toml', 'pom.xml', 'build.gradle', 'build.gradle.kts', 'composer.json', 'Gemfile', 'mix.exs', 'pubspec.yaml', 'Package.swift', 'platformio.ini', 'project.godot', '.git'];
export function findRoot(start = process.cwd()) {
  let d = path.resolve(start);
  for (;;) {
    if (ROOT_MARKERS.some((f) => fs.existsSync(path.join(d, f)))) return d;
    const up = path.dirname(d); if (up === d) return path.resolve(start); d = up;
  }
}

// ---------- state (.ultron/state.json, .ultron/config.json) ----------
export function readState(root) { return readJsonc(path.join(root, '.ultron', 'state.json')) || {}; }
export function writeState(root, patch) {
  ultronDir(root);
  const s = { ...readState(root), ...patch };
  // Atomic: a gate run by the Stop hook and one run by Claude may finish together; a torn file would lose all state.
  try { atomicWrite(path.join(root, '.ultron', 'state.json'), JSON.stringify(s, null, 1)); } catch { fs.writeFileSync(path.join(root, '.ultron', 'state.json'), JSON.stringify(s, null, 1)); }
  return s;
}
export function readConfig(root) {
  return { stopGate: 'fast', compressBash: true, pkgGuard: true, ...(readJsonc(path.join(root, '.ultron', 'config.json')) || {}), ...(readJsonc(path.join(root, '.claude', 'ultron', 'config.json')) || {}) };
}
// A cheap fingerprint of the working tree: HEAD + porcelain status + mtimes of changed files.
export function treeFingerprint(root) {
  const head = runSync('git', ['rev-parse', 'HEAD'], { cwd: root });
  const st = runSync('git', ['-c', 'core.quotePath=false', 'status', '--porcelain', '-uall'], { cwd: root });
  if (st.status !== 0) return null;
  let sig = (head.stdout || '').trim() + '|';
  for (const line of st.stdout.split('\n').filter(Boolean)) {
    const f = line.slice(3).trim().split(' -> ').pop().replace(/^"|"$/g, '');
    if (/^\.ultron\//.test(f)) continue;
    let m = 0; try { m = fs.statSync(path.join(root, f)).mtimeMs; } catch {}
    sig += line.slice(0, 2) + f + ':' + Math.round(m) + ';';
  }
  return sig;
}

// ---------- output compression ----------
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g;
export const stripAnsi = (s) => String(s || '').replace(ANSI, '');
export const ERR_RE = /\b(error|err!|errors?:|failed|failure|fatal|exception|panic|cannot|can't|unable to|not found|no such|denied|forbidden|refused|timed? ?out|unauthorized|ENOENT|EACCES|EADDRINUSE|ECONNREFUSED|ERESOLVE|ETARGET|E404|TS\d{4}|assert(ion)?|expected|received|traceback|segfault)\b|[✗✖×⨯]|FAIL\b|^E\s{2,}/i;
export const NOISE_RE = /^(npm (warn|notice) (deprecated|using --force)|\s*at .*(node:internal|node_modules[\\/])|\s*at (process|Module|Object|async Promise)\.|[-\\|/]\s*$|[.\s]*$|[\s⎯─━═_=*~·.-]{3,}(\[\d+\/\d+\])?[\s⎯─━═_=*~·.-]*$|\s*(Start at|Duration|Time:|Ran all test suites))/i;
export function compress(text, { maxLines = 20, width = 220, tail = 5 } = {}) {
  const lines = stripAnsi(text).split(/\r?\n/)
    .map((l) => (l.includes('\r') ? l.split('\r').pop() : l).trimEnd().replace(/^npm (error|ERR!) ?/, ''))
    .filter((l) => l.trim() && !NOISE_RE.test(l) && !/^(A complete log of this run|For a full report see|\/.*\/_logs\/|[A-Z]:\\.*\\_logs\\)/.test(l.trim()));
  const prio = new Map();
  const set = (i, p) => { if (!prio.has(i) || prio.get(i) > p) prio.set(i, p); };
  lines.forEach((l, i) => { if (ERR_RE.test(l)) { set(i, 0); if (i + 1 < lines.length) set(i + 1, 1); } });
  for (let i = Math.max(0, lines.length - tail); i < lines.length; i++) set(i, 2);
  const seen = new Map(); const cand = [];
  for (const i of [...prio.keys()].sort((a, b) => a - b)) {
    const key = lines[i].replace(/\d+/g, '#').trim();
    if (seen.has(key)) { seen.set(key, seen.get(key) + 1); continue; }
    seen.set(key, 1); cand.push(i);
  }
  const keep = new Set(cand.slice().sort((a, b) => prio.get(a) - prio.get(b) || a - b).slice(0, maxLines));
  const res = cand.filter((i) => keep.has(i)).map((i) => (lines[i].length > width ? lines[i].slice(0, width) + '…' : lines[i]));
  const dropped = cand.length - keep.size;
  const dup = [...seen.values()].reduce((a, n) => a + n - 1, 0);
  if (dropped || dup) res.push(`(${[dropped && dropped + ' more lines in log', dup && dup + ' repeats collapsed'].filter(Boolean).join(', ')})`);
  return res;
}
// Access-log lines (uvicorn, gunicorn, werkzeug, morgan, next dev) are not errors even when they say 404.
export const ACCESS_LOG = /"\s?(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) \S+ HTTP\/[\d.]+"\s+\d{3}|^\s*(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) \/\S* \d{3} in \d|__ultron_404_check/;
export const NET_HINT = /\b(403|407|ENOTFOUND|EAI_AGAIN|ECONNRESET|ETIMEDOUT|CERT_|certificate|self.signed|getaddrinfo|proxy)\b/i;

// ---------- args ----------
export function parseArgs(argv, bools = []) {
  const o = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') { o['--'] = argv.slice(i + 1); break; }
    if (a.startsWith('--')) {
      const [k, ...rest] = a.slice(2).split('='); const v = rest.length ? rest.join('=') : undefined;
      if (v !== undefined) o[k] = v;
      else if (bools.includes(k) || i + 1 >= argv.length || argv[i + 1].startsWith('--')) o[k] = true;
      else o[k] = argv[++i];
    } else o._.push(a);
  }
  return o;
}
export const secs = (t) => ((Date.now() - t) / 1000).toFixed(1) + 's';
export const kb = (n) => (n >= 1024 * 1024 ? (n / 1048576).toFixed(1) + 'MB' : Math.max(1, Math.round(n / 1024)) + 'KB');

// ---------- python ----------
export function pythonBin(root) {
  for (const p of ['.venv/bin/python', 'venv/bin/python', '.venv/Scripts/python.exe', 'venv/Scripts/python.exe']) {
    if (fs.existsSync(path.join(root, p))) return path.join(root, p);
  }
  return IS_WIN ? 'python' : 'python3';
}
export const isPython = (root) => ['pyproject.toml', 'requirements.txt', 'setup.py', 'manage.py'].some((f) => fs.existsSync(path.join(root, f)));

// ---------- routes in code (Express/Hono/Fastify + FastAPI/Flask) ----------
export function findCodeRoutes(root, relFiles) {
  const out = [];
  const JS = /\b(?:app|router|server|api|r|fastify|hono)\.(get|post|put|patch|delete)\(\s*['"`](\/[^'"`]*)['"`]/g;
  const PY = /@(?:app|router|api|bp|blueprint)\.(get|post|put|patch|delete|route)\(\s*['"](\/[^'"]*)['"]/g;
  for (const f of relFiles) {
    if ((/(\.|\/)(test|spec)\.|(^|\/)tests?\//.test(f))) continue;
    const isJs = /\.(m?[jt]s|cjs)$/.test(f), isPy = /\.py$/.test(f);
    if (!isJs && !isPy) continue;
    const t = readText(path.join(root, f));
    for (const m of t.matchAll(isJs ? JS : PY)) out.push({ method: m[1] === 'route' ? 'GET' : m[1].toUpperCase(), path: m[2], file: f });
  }
  return out;
}

// ---------- server lifecycle (used by smoke and flow) ----------
// Picks how to start the app: --cmd, package.json scripts, or a Python app. Returns null if unknown.
export function detectServerCmd(root, { prod = false } = {}) {
  const pkg = readPkg(root);
  if (pkg && pkg.scripts) {
    if (prod && pkg.scripts.start) return 'npm run start';
    if (!prod && pkg.scripts.dev) return 'npm run dev';
    if (pkg.scripts.start) return 'npm run start';
  }
  if (isPython(root)) {
    const py = shQuote(pythonBin(root));
    if (fs.existsSync(path.join(root, 'manage.py'))) return `${py} manage.py runserver 127.0.0.1:$PORT --noreload`;
    for (const f of ['main.py', 'app.py', 'app/main.py', 'src/main.py', 'src/app.py', 'api/main.py']) {
      const t = readText(path.join(root, f));
      const mod = f.replace(/\.py$/, '').replace(/\//g, '.');
      if (/FastAPI\(/.test(t)) { const v = (t.match(/^(\w+)\s*=\s*FastAPI\(/m) || [, 'app'])[1]; return `${py} -m uvicorn ${mod}:${v} --port $PORT`; }
      if (/Flask\(/.test(t)) return `${py} -m flask --app ${mod} run --port $PORT`;
    }
  }
  return null;
}
export async function startServer({ root, cmd, timeoutS = 90, logName = 'server' }) {
  const port = await freePort();
  const logFile = path.join(ultronDir(root, 'logs'), `${logName}.log`);
  const logStream = fs.createWriteStream(logFile);
  const env = quietEnv({ PORT: String(port), BROWSER: 'none', HOST: '127.0.0.1' }); delete env.CI;
  const line = IS_WIN ? cmd.replace(/\$PORT\b/g, String(port)) : cmd;
  const child = spawnShell(line, { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'], detached: !IS_WIN });
  const srv = { text: '', child, logFile, base: null, exited: null, port };
  // Server logs on disk are redacted line by line (a secret printed by the app must not land in a log file).
  let pending = '';
  const onData = (b) => { const s = b.toString(); srv.text += s; pending += s; const i = pending.lastIndexOf('\n'); if (i >= 0) { logStream.write(redactText(pending.slice(0, i + 1))); pending = pending.slice(i + 1); } };
  child.stdout.on('data', onData); child.stderr.on('data', onData);
  child.on('exit', (c) => { srv.exited = c; });
  srv.stop = () => { killTree(child); if (pending) logStream.write(redactText(pending)); pending = ''; logStream.end(); };
  process.on('exit', () => killTree(child));
  process.on('SIGINT', () => { killTree(child); process.exit(130); });
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutS * 1000 && srv.exited === null) {
    const m = stripAnsi(srv.text).match(/https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d+)/);
    const candidate = m ? `http://localhost:${m[2]}` : `http://localhost:${port}`;
    try { await fetch(candidate + '/', { signal: AbortSignal.timeout(60_000), redirect: 'manual' }); srv.base = candidate; break; } catch { await sleep(600); }
  }
  srv.bootSecs = ((Date.now() - t0) / 1000).toFixed(1);
  return srv;
}

// ---------- playwright (from the project, with system Chrome fallback) ----------
export async function launchBrowser(root) {
  // Project first; then a global install (Python or other non-Node projects): npm i -g playwright
  // Then ULTRON_MODULES_DIR and NODE_PATH entries (preinstalled tool folders in cloud sandboxes).
  const bases = [path.join(root, 'package.json')];
  for (const d of [process.env.ULTRON_MODULES_DIR, ...String(process.env.NODE_PATH || '').split(path.delimiter)]) if (d && d.trim()) bases.push(path.join(path.resolve(d.trim()), 'noop.js'));
  const g = runSync('npm', ['root', '-g'], { timeout: 10_000 }); if (g.status === 0 && g.stdout.trim()) bases.push(path.join(g.stdout.trim(), 'noop.js'));
  let pw = null;
  for (const b of bases) { const req = createRequire(b); for (const m of ['playwright', '@playwright/test', 'playwright-core']) { try { pw = req(m); break; } catch {} } if (pw) break; }
  if (!pw) return { why: 'playwright not found (Node projects: npm i -D -E playwright; Python/other: npm i -g playwright; or set ULTRON_MODULES_DIR to a node_modules folder that has it)' };
  const paths = [process.env.ULTRON_CHROME, process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].filter(Boolean);
  // Any Chromium build already in a Playwright browsers folder (another revision than this playwright expects still runs headless).
  for (const dir of [process.env.PLAYWRIGHT_BROWSERS_PATH, path.join(os.homedir(), '.cache', 'ms-playwright'), path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright')].filter((d) => d && d !== '0')) {
    let entries = []; try { entries = fs.readdirSync(dir).filter((e) => /^chromium(_headless_shell)?-\d+$/.test(e)).sort().reverse(); } catch {}
    for (const e of entries) for (const rel of ['chrome-linux/chrome', 'chrome-linux64/chrome', 'chrome-headless-shell-linux64/chrome-headless-shell', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium', 'chrome-win/chrome.exe', 'chrome-win64/chrome.exe']) paths.push(path.join(dir, e, rel));
  }
  // Report the first failure (the bundled Chromium, the one to install): later channel fallbacks only add noise such as "msedge not found".
  let why = '';
  for (const o of [{}, { channel: 'chrome' }, { channel: 'msedge' }, ...[...new Set(paths)].filter((p) => fs.existsSync(p)).map((p) => ({ executablePath: p }))]) {
    try { return { browser: await pw.chromium.launch({ headless: true, args: ['--disable-background-networking', '--disable-component-update', '--no-first-run', '--disable-sync'], ...o }) }; } catch (e) { if (!why) why = e.message.split('\n')[0]; }
  }
  return { why: why + ' (run: npx playwright install chromium; offline or blocked downloads: this check is NOT_RUN(unavailable), not a code problem)' };
}

// ---------- features.json ----------
export function readFeatures(root) {
  const f = path.join(root, 'features.json');
  const j = readJsonc(f);
  if (!j) return null;
  const list = Array.isArray(j) ? j : j.features || [];
  return { file: f, doc: j, list };
}
export function gitShort(root, args) { const r = runSync('git', args, { cwd: root }); return r.status === 0 ? r.stdout.trim() : ''; }

// =====================================================================================
// v5: three-state verification model. Every check ends in exactly one state.
//   PASS     it ran and passed
//   FAIL     it ran and failed
//   NOT_RUN  it did not produce a verdict; reason says why:
//            unavailable (tool/browser/deps missing) | not_applicable (nothing to check here)
//            inconclusive (timeout, crash, unreadable output) | skipped (by flag/config) | empty (no tests found)
// Only PASS is green. NOT_RUN is never reported or stored as success.
export const PASS = 'PASS', FAIL = 'FAIL', NOT_RUN = 'NOT_RUN';
export const verdict = (state, reason = null, detail = '') => ({ state, reason, detail });
export const isGreen = (v) => v && v.state === PASS;
// Combine step verdicts: any FAIL -> FAIL; any inconclusive/unavailable -> NOT_RUN(inconclusive); >=1 PASS -> PASS; else NOT_RUN.
export function combine(list) {
  const vs = list.filter(Boolean);
  if (vs.some((v) => v.state === FAIL)) return verdict(FAIL, null, vs.filter((v) => v.state === FAIL).map((v) => v.name).join(','));
  const bad = vs.filter((v) => v.state === NOT_RUN && ['inconclusive', 'unavailable', 'empty'].includes(v.reason));
  // One shared reason is kept as is (e.g. all unavailable); mixed reasons collapse to inconclusive.
  if (bad.length) return verdict(NOT_RUN, new Set(bad.map((v) => v.reason)).size === 1 ? bad[0].reason : 'inconclusive', bad.map((v) => `${v.name}:${v.reason}`).join(','));
  if (vs.some((v) => v.state === PASS)) return verdict(PASS);
  return verdict(NOT_RUN, vs.length ? 'skipped' : 'not_applicable');
}
export const fmtVerdict = (v) => v.state === NOT_RUN ? `NOT_RUN(${v.reason})` : v.state;
// A test command's output says no test ran (jest/vitest, pytest, node:test, mocha, unittest, go, cargo, ...).
export const EMPTY_TESTS = /No test files found|No tests found|no tests ran|collected 0 items|# tests 0\b|\b0 passing\b|Couldn't find any files to test|Ran 0 tests|\b0 tests? (passed|ran)|No test suite found|No affected test files|running 0 tests|\[no test files\]|No tests to run|No test is available|\b[1-9]\d* skipped\b|^# skipped [1-9]/im;
// At least one test ran (passed, failed or errored): not empty, whatever "no tests found" line the run also printed.
export const TESTS_RAN = /\b[1-9]\d* (passed|failed|passing|failing|errors?|tests? passed)\b|^# (pass|fail) [1-9]|Tests run: [1-9]|^(ok|FAIL)\s/im;
// One verdict for one run of a whole test command (tst, flaky): a missing runner, a timeout or an empty suite is never
// PASS, and a missing runner is never a code FAIL.
export function testRunVerdict(r) {
  const out = r.out || '';
  if (r.spawnError) return verdict(NOT_RUN, 'unavailable', r.spawnError);
  if (r.timedOut) return verdict(NOT_RUN, 'inconclusive', 'timed out (process tree killed)');
  if ((r.code === 127 || /is not recognized as an internal or external command/.test(out)) && stripAnsi(out).trim().split('\n').length <= 6) { const m = out.match(/([\w@./-]+): (?:command )?not found|'([^']+)' is not recognized/); return verdict(NOT_RUN, 'unavailable', `command not found${m ? ': ' + (m[1] || m[2]) : ''}`); }
  if ((r.code === 5 || EMPTY_TESTS.test(out)) && !TESTS_RAN.test(out)) return verdict(NOT_RUN, 'empty', 'no tests were found or run');
  if (r.code === 0) return verdict(PASS);
  if (r.code === null) return verdict(NOT_RUN, 'inconclusive', `killed by ${r.signal || 'a signal'}`);
  return verdict(FAIL, null, `exit ${r.code}`);
}

// Async run with a hard timeout that kills the whole process tree. Never throws.
// Returns { code, signal, timedOut, spawnError, out, ms }.
export function runAsync(cmd, args, { cwd, env, timeoutMs = 600_000, shellLine = false, maxBytes = 32 * 1024 * 1024 } = {}) {
  return new Promise((resolve) => {
    const t0 = Date.now(); let out = ''; let done = false; let timedOut = false; let child;
    try {
      child = shellLine ? spawnShell(cmd, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], detached: !IS_WIN })
        : IS_WIN ? spawn([cmd, ...args].map(shQuote).join(' '), { cwd, env, shell: true, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
          : spawn(cmd, args, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) { return resolve({ code: null, signal: null, timedOut: false, spawnError: e.message, out: '', ms: 0 }); }
    // Output past maxBytes keeps its head and its tail: the summary and the failures a test run prints last are not lost.
    // Streams decode as UTF-8 across chunk boundaries (no broken multi-byte characters).
    let tail = ''; let dropped = 0;
    const add = (s) => { if (out.length < maxBytes / 2) { out += s; return; } tail += s; if (tail.length > maxBytes) { dropped += tail.length - maxBytes / 2; tail = tail.slice(-maxBytes / 2); } };
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data', add); child.stderr.on('data', add);
    const hardKill = () => { try { if (!IS_WIN && child.pid) process.kill(-child.pid, 'SIGKILL'); } catch {} try { child.kill('SIGKILL'); } catch {} };
    let graceT = null; let graceE = null;
    const timer = setTimeout(() => { timedOut = true; killTree(child); setTimeout(hardKill, 2000).unref(); graceT = setTimeout(() => finish(null, 'SIGKILL'), 5000); }, timeoutMs);
    const finish = (code, signal, spawnError) => {
      if (done) return; done = true; clearTimeout(timer); clearTimeout(graceT); clearTimeout(graceE);
      const text = dropped ? `${out}\n… [${dropped} characters of output omitted] …\n${tail}` : out + tail;
      resolve({ code, signal, timedOut, spawnError: spawnError || null, out: text, ms: Date.now() - t0 });
    };
    child.on('error', (e) => finish(null, null, e.code === 'ENOENT' ? `command not found: ${cmd}` : e.message));
    child.on('close', (code, signal) => finish(code, signal));
    // The command exited but a background process it started still holds stdout open ("npm test" that spawns a server):
    // the verdict is the command's own exit code, not a timeout. Leftover processes in its group are stopped.
    child.on('exit', (code, signal) => { graceE = setTimeout(() => { if (!IS_WIN && child.pid) { try { process.kill(-child.pid, 'SIGTERM'); } catch {} } child.stdout.destroy(); child.stderr.destroy(); finish(code, signal); }, 3000); });
  });
}

// ---------- package manager detection (packageManager field > lockfile > config > npm) ----------
export function detectPM(root) {
  const cfg = readConfig(root);
  if (cfg.packageManager && /^(npm|pnpm|yarn|bun)$/.test(cfg.packageManager)) return { pm: cfg.packageManager, source: 'config' };
  const pkg = readPkg(root) || {};
  const m = String(pkg.packageManager || '').match(/^(npm|pnpm|yarn|bun)@?/);
  if (m) return { pm: m[1], source: 'packageManager field' };
  const has = (f) => fs.existsSync(path.join(root, f));
  if (has('pnpm-lock.yaml')) return { pm: 'pnpm', source: 'pnpm-lock.yaml' };
  if (has('yarn.lock')) return { pm: 'yarn', source: 'yarn.lock' };
  if (has('bun.lock') || has('bun.lockb')) return { pm: 'bun', source: 'bun.lock' };
  if (has('package-lock.json')) return { pm: 'npm', source: 'package-lock.json' };
  return { pm: 'npm', source: 'default' };
}
// Command that runs a package.json script with the project's package manager, without installing anything.
export function pmScript(pm, script) {
  if (pm === 'yarn') return ['yarn', ['run', script]];
  if (pm === 'pnpm') return ['pnpm', ['run', '--silent', script]];
  if (pm === 'bun') return ['bun', ['run', script]];
  return ['npm', ['run', '--silent', script]];
}
// Resolve a locally installed package's executable to `node <file>` (works for every package manager and OS).
export function localBin(root, pkgName, binName = pkgName) {
  try {
    const req = createRequire(path.join(root, 'package.json'));
    const pj = req.resolve(`${pkgName}/package.json`);
    const meta = JSON.parse(fs.readFileSync(pj, 'utf8'));
    const rel = typeof meta.bin === 'string' ? meta.bin : meta.bin && meta.bin[binName];
    return rel ? path.join(path.dirname(pj), rel) : null;
  } catch { return null; }
}

// ---------- files ----------
export function atomicWrite(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.ultron-tmp-${process.pid}`;
  fs.writeFileSync(tmp, content);
  fs.renameSync(tmp, file);
}
export const sha256 = async (text) => (await import('node:crypto')).createHash('sha256').update(text).digest('hex');
export const sha256Sync = (text) => createHashSync(text);
function createHashSync(text) { return _createHash('sha256').update(String(text)).digest('hex'); }
// Logs on disk are redacted: a log file must never become the place a secret leaks from.
export function writeLog(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, redactText(stripAnsi(text)));
}
export const KIT_VERSION = '10.1.0';

// Extra request headers for remote checks (preview protection bypass, basic auth), passed by preview.mjs or set by the user.
// Never logged. Format: JSON object in ULTRON_EXTRA_HEADERS.
export function extraHeaders() {
  try { const h = JSON.parse(process.env.ULTRON_EXTRA_HEADERS || '{}'); return h && typeof h === 'object' ? Object.fromEntries(Object.entries(h).filter(([k, v]) => k && typeof v === 'string' && v)) : {}; } catch { return {}; }
}

// Whole-suite test command for a project, as one shell line, or null (used by flaky, mutate and bisect).
// Never installs anything: package.json "test" script, pytest, go test, cargo test, Maven, Gradle, dotnet test, PHPUnit.
export function detectTestCmd(root) {
  const pkg = readPkg(root);
  const t = pkg && pkg.scripts && pkg.scripts.test;
  if (t && !/no test specified/i.test(t)) { const [c, args] = pmScript(detectPM(root).pm, 'test'); return [c, ...args].map(shQuote).join(' '); }
  if (isPython(root) || fs.existsSync(path.join(root, 'pytest.ini'))) return `${shQuote(pythonBin(root))} -m pytest -q`;
  const has = (f) => fs.existsSync(path.join(root, f));
  if (has('go.mod')) return 'go test ./...';
  if (has('Cargo.toml')) return 'cargo test';
  // The same ecosystems gate.mjs covers: Maven, Gradle (wrapper first), .NET, PHPUnit.
  if (has('pom.xml')) return IS_WIN ? (has('mvnw.cmd') ? 'mvnw.cmd -B test' : 'mvn -B test') : (has('mvnw') ? 'sh ./mvnw -B test' : 'mvn -B test');
  if (['build.gradle', 'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts'].some(has)) return IS_WIN ? (has('gradlew.bat') ? 'gradlew.bat test --console=plain' : 'gradle test --console=plain') : (has('gradlew') ? 'sh ./gradlew test --console=plain' : 'gradle test --console=plain');
  let entries = []; try { entries = fs.readdirSync(root); } catch {}
  const net = entries.filter((f) => /\.(slnx?|csproj|fsproj|vbproj)$/.test(f)).sort(); const sln = net.find((f) => /\.slnx?$/.test(f)) || net[0];
  if (sln) return `dotnet test ${shQuote(sln)} --nologo`;
  if (has('vendor/bin/phpunit') && (has('phpunit.xml') || has('phpunit.xml.dist'))) return IS_WIN ? 'vendor\\bin\\phpunit.bat --colors=never' : 'vendor/bin/phpunit --colors=never';
  return null;
}
// Environment for repeated test runs: no colour, no bytecode cache (a restored file must never reuse a stale .pyc),
// and no NODE_TEST_CONTEXT (a nested `node --test` would report to a parent runner and exit 0).
export function testEnv(extra = {}) {
  const { NODE_TEST_CONTEXT, ...env } = process.env;
  return { ...env, CI: '1', FORCE_COLOR: '0', NO_COLOR: '1', PYTHONDONTWRITEBYTECODE: '1', ...extra };
}
