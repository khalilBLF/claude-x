// Family-aware output squeezer: keeps every fact Claude acts on (which test failed, the assertion, file:line of each
// diagnostic, the summary counts) and drops the rest (passing tests, progress bars, code frames, stack noise, repeats).
// Lossless where it matters: failing test names and diagnostic locations are listed, never collapsed into "N repeats".
// Used by the PostToolUse hook, q.mjs and gate.mjs. Pure functions, no I/O.
import { stripAnsi, ERR_RE, NOISE_RE } from './_lib.mjs';

const MAX_LINES_IN = 60_000;
const SRC_EXT = 'c|cc|cpp|cs|css|dart|ex|exs|fs|go|h|hpp|java|jsx?|kt|kts|less|lua|m|mjs|cjs|php|py|rb|rs|sass|scala|scss|sql|svelte|swift|tsx?|mts|cts|vue|astro|ya?ml|json|toml|prisma';
// The lookbehind starts a match only where a path can start (not inside a run of name characters): without it a long
// line with no location (minified code, a blob) costs quadratic time (96 KB took 18 s; now a few ms).
const LOC_RE = new RegExp(`(?<![\\w@.~+\\-\\[\\]()])((?:[A-Za-z]:)?[\\\\/]?(?:[\\w@.~+\\-\\[\\]()]+[\\\\/])*[\\w@.+\\-\\[\\]()]+\\.(?:${SRC_EXT})):(\\d+)(?::(\\d+))?`);
const LOC_RE_G = new RegExp(LOC_RE.source, 'g');
// Cheap linear pre-check: most lines hold no "file.ext:line" at all and skip the location regex.
const HAS_LOC = new RegExp(`\\.(?:${SRC_EXT}):\\d`);
const ONLY_LOC_RE = new RegExp(`^${LOC_RE.source}:?\\s*\\w*(Error|Exception|Failure)?$`);
const VENDOR_RE = /node_modules|site-packages|dist-packages|node:internal|\/usr\/lib\/|\/rustc\/|\/go\/src\/|\.cargo\/registry|vitest\/dist|jest-circus|_pytest\//;

export function cleanLines(text) {
  let lines = stripAnsi(String(text ?? '')).split(/\r?\n/);
  if (lines.length > MAX_LINES_IN) lines = [...lines.slice(0, 2_000), `… ${lines.length - 22_000} lines skipped …`, ...lines.slice(-20_000)];
  // A line past 4000 characters (minified code, a data blob) keeps its start and end: diagnostics put file:line first.
  return lines.map((l) => { l = (l.includes('\r') ? l.split('\r').filter(Boolean).pop() || '' : l).replace(/\t/g, '  ').trimEnd(); return l.length > 4000 ? `${l.slice(0, 3000)} … (+${l.length - 3500} chars) … ${l.slice(-500)}` : l; });
}
const cut = (s, n = 220) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const rel = (p, cwd) => {
  let s = String(p).replace(/\\/g, '/');
  if (s.startsWith('(') && !s.includes(')')) s = s.slice(1);
  if (cwd) { const c = String(cwd).replace(/\\/g, '/').replace(/\/$/, '') + '/'; if (s.startsWith(c)) s = s.slice(c.length); }
  return s.replace(/^\.\//, '');
};

// ---------------------------------------------------------------- tests
const SUMMARY_RES = [
  /^\s*(Test Files|Tests|Test Suites|Snapshots):?\s+.*\d/,                                   // vitest, jest
  /^=+ .*\b(passed|failed|errors?|skipped|xfailed|xpassed|deselected|warnings?)\b.* in [\d.]+m?s/i, // pytest
  /^\d+ (failed|passed|errors?)(, \d+ \w+)* in [\d.]+m?s/,                                   // pytest -q tail
  /^(ok|FAIL)\s+\S+\s+(\(cached\)|[\d.]+s)/, /^FAIL$/, /^PASS$/,                                // go
  /^test result: /,                                                                           // cargo
  /^\s*\d+ (passing|failing|pending)\b/,                                                       // mocha
  /^\s+\d+ (passed|failed|flaky|skipped|did not run|interrupted)\b/,                           // playwright
  /^Ran \d+ tests? in /, /^(FAILED|OK) \((failures|errors|skipped)?/,                         // unittest
  /^# (tests|pass|fail) \d+$/, /^ℹ (tests|pass|fail) \d+$/,                                    // node:test (TAP, spec)
];
const HEAD_RES = [
  /^\s*FAIL\s+\S.*\s>\s\S/,                 // vitest: FAIL  file > suite > test
  /^\s*FAIL\s+\S+\.(test|spec)\.[cm]?[jt]sx?\s*\[/, // vitest: file-level failure (import/collect error)
  /^\s*●\s+\S/,                             // jest: ● suite › test
  /^_{3,} .+ _{3,}$/,                       // pytest: ____ test_name ____
  /^\s*--- FAIL: /,                         // go
  /^---- .+ stdout ----$/,                  // cargo
  /^\s{0,4}\d+\) \S/,                       // mocha, playwright
  /^(ERROR|FAIL): test\w* \(/,              // unittest
  /^\s*not ok \d+ - \S/,                   // node:test / TAP
];
const MARK_RE = /^\s*(×|✕|✗|✘)\s+\S/;     // per-test failure marks in listings
const PASS_RE = /^\s*(✓|√|✔|PASSED\b|ok\s+\d|test \S+ \.\.\. ok$|=== (RUN|PAUSE|CONT)\b|--- PASS:|PASS\s+\S)/;
const SEP_RE = /^(?!(_ )+_?$)[\s⎯─━═_=\-~·.]{6,}(\[\d+\/\d+\])?[\s⎯─━═_=\-~·.]*$/;
const SECTION_END_RE = /short test summary info|^\s*(Test Files|Tests|Test Suites)\s|^=+ (FAILURES|ERRORS|warnings summary) =+$|^failures:$|^Summary of all failing tests/;
const INFO_RE = /(Error\b|Error:|Exception|assert|Assert|expected|Expected|Received|received|panicked|thrown|throws|Timeout|timed out|\bwant\b|\bgot\b|!==?|\s===?\s|toBe|toEqual|toMatch|toHave|toThrow|^E\s{2,}\S|^\s*→|^\s*>\s|left:|right:|Diff:|not ok|\bactual: )/;
const CODE_FRAME_RE = /^\s*(>\s*)?\d+\s*\|/;
const DIFF_HDR_RE = /^\s*[-+] (Expected|Received)\b|^\s*(- Expected|\+ Received)|^\s*\+ expected - actual/;
const DIFF_RE = /^\s*[-+]\s*\S/;

const cleanHead = (l) => l.trim().replace(/^_+\s*|\s*_+$/g, '').replace(/^FAIL\s+/, '').replace(/^●\s+/, '').replace(/^\d+\)\s+/, '').replace(/^not ok \d+ - /, '')
  .replace(/^--- FAIL: (\S+) \([\d.]+s\)$/, '$1').replace(/^---- (.+) stdout ----$/, '$1').replace(/\s*[─━⎯]{3,}\s*$/, '');
function testFacts(lines, cwd) {
  const summary = []; const seenSum = new Set();
  for (const l of lines) if (SUMMARY_RES.some((r) => r.test(l))) { const t = l.trim().replace(/^=+\s*|\s*=+$/g, '').replace(/^(#|ℹ)\s+/, ''); if (!seenSum.has(t)) { seenSum.add(t); summary.push(t); } }
  const blocks = []; let cur = null;
  const close = () => { if (cur) blocks.push(cur); cur = null; };
  const goRun = new Map(); let lastRun = null;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const run = l.match(/^=== (?:RUN|CONT)\s+(\S+)/);
    if (run) { lastRun = run[1]; if (!goRun.has(lastRun)) goRun.set(lastRun, []); if (cur && cur.go) close(); continue; }
    if (lastRun && /^\s{4,}\S/.test(l) && !(cur && cur.go)) goRun.get(lastRun).push(l);
    if (HEAD_RES.some((r) => r.test(l))) {
      close();
      const gf = l.match(/^\s*--- FAIL: (\S+)/);
      cur = { head: cleanHead(l), body: gf ? [...(goRun.get(gf[1]) || [])] : [], go: !!gf, numbered: /^\s{0,4}\d+\) /.test(l) };
      continue;
    }
    if (!cur) continue;
    if (cur.go && !/^\s{4,}\S/.test(l)) { close(); continue; }
    if (SEP_RE.test(l) || SECTION_END_RE.test(l) || PASS_RE.test(l) || /^\s*# Subtest:|^\s*\.\.\.$/.test(l) || cur.body.length > 60) { close(); continue; }
    cur.body.push(l);
  }
  close();
  const facts = [];
  for (const b of blocks) {
    const msgs = []; const diff = []; let loc = null; let firstLoc = null; let skip = false; let takeNext = false;
    const firstBody = b.body.find((x) => x.trim());
    if (b.numbered && firstBody && /^\s{4,}\S.*:$/.test(firstBody) && !INFO_RE.test(firstBody)) b.head += ' > ' + firstBody.trim().replace(/:$/, '');
    let raised = null;
    for (const raw of b.body) {
      const l = raw.trim();
      if (/^Call log:$/.test(l)) { skip = true; continue; }
      if (skip) { if (!l) skip = false; continue; }
      if (takeNext && l && !LOC_RE.test(l) && msgs.length < 4) { msgs.push(cut(l, 260)); takeNext = false; continue; }
      if (l === '---' || l === '...' || /^(name|code|operator|stack|failureType|location): /.test(l)) { const lm = l.match(/^location: '?(.+?)'?$/); if (lm) { const m2 = lm[1].match(LOC_RE); if (m2 && !loc) loc = `${rel(m2[1], cwd)}:${m2[2]}${m2[3] ? ':' + m2[3] : ''}`; } continue; }
      if (!l || CODE_FRAME_RE.test(raw) || /^\s*\|\s*\^/.test(raw) || /^\^+$/.test(l)) continue;
      const m = HAS_LOC.test(l) ? l.match(LOC_RE) : null;
      if (m && !VENDOR_RE.test(l)) { const lc = `${rel(m[1], cwd)}:${m[2]}${m[3] ? ':' + m[3] : ''}`; if (!firstLoc) firstLoc = lc; if (!loc && /\.(test|spec)\.|test_|_test\.|tests?\//.test(lc)) loc = lc; }
      if (/^\s*at\s/.test(raw) || /^\s*❯\s/.test(raw) || VENDOR_RE.test(l)) continue;
      if (DIFF_HDR_RE.test(raw)) continue;
      if (DIFF_RE.test(raw)) { if (diff.length < 8) diff.push(l.replace(/\s+/g, ' ')); continue; }
      const only = m ? l.match(ONLY_LOC_RE) : null;
      if (only) { const lc = `${rel(only[1], cwd)}:${only[2]}`; if (!/\.(test|spec)\.|test_|_test\.|tests?\//.test(lc) && !raised) raised = lc; continue; }
      const ml = l.replace(/^E\s+/, '').replace(/^>\s+/, '> ').replace(LOC_RE, (x) => (VENDOR_RE.test(x) ? x : rel(x, cwd)));
      if (INFO_RE.test(l) && msgs.length < 4 && !msgs.includes(ml)) { msgs.push(ml); if (/panicked at .*:$/.test(l)) takeNext = true; }
      else if (/^\s{4,}\S+\.go:\d+:/.test(raw) && msgs.length < 4) msgs.push(ml);
    }
    const at = loc || firstLoc;
    facts.push({ head: b.head, msgs, diff, loc: at && raised && raised !== at ? `${at} (raised at ${raised})` : at || raised });
  }
  // listing marks (× test name → message) when the run printed no detail blocks
  const marks = [];
  if (!facts.length) for (let i = 0; i < lines.length; i++) if (MARK_RE.test(lines[i])) {
    const next = (lines[i + 1] || '').trim();
    marks.push({ head: lines[i].trim().replace(/^(×|✕|✗|✘)\s+/, '').replace(/\s+\d+ms$/, ''), msgs: /^→/.test(next) ? [next.replace(/^→\s*/, '')] : [], diff: [], loc: null });
  }
  const failedLines = lines.filter((l) => /^FAILED\s+\S|^test \S+ \.\.\. FAILED$|^ERROR\s+\S+::/.test(l)).map((l) => l.trim());
  return { summary, facts: facts.length ? facts : marks, failedLines };
}

function renderTests(lines, { cwd, maxFull = 12 } = {}) {
  const { summary, facts, failedLines } = testFacts(lines, cwd);
  if (!summary.length && !facts.length && !failedLines.length) return null;
  const out = [];
  if (summary.length) out.push('tests: ' + summary.join(' · '));
  const useFacts = facts.filter((f) => f.msgs.length || f.loc || f.diff.length);
  const list = useFacts.length ? useFacts : facts;
  if (list.length) {
    const seen = new Map();
    list.forEach((f, i) => {
      const key = f.msgs.join('|').replace(LOC_RE_G, '§') + '#' + f.diff.join('|');
      const at = f.loc ? `  at ${f.loc}` : '';
      if (i >= maxFull) { if (i === maxFull) out.push(`+${list.length - maxFull} more failing: ${list.slice(maxFull).map((x) => cut(x.head, 90) + (x.loc ? ' @' + x.loc : '')).join('; ')}`); return; }
      out.push('✗ ' + cut(f.head, 200));
      if (key.length > 1 && seen.has(key)) { out.push(`  same error as ✗${seen.get(key)}${at}`); return; }
      seen.set(key, i + 1);
      for (const m of f.msgs) out.push('  ' + cut(m, 260));
      if (f.diff.length) out.push('  diff: ' + cut(f.diff.join(' | '), 300));
      if (at) out.push(at);
    });
  } else if (failedLines.length) out.push(...failedLines.slice(0, 25).map((l) => cut(l, 240)), ...(failedLines.length > 25 ? [`+${failedLines.length - 25} more FAILED lines`] : []));
  // errors outside any test block (collection errors, crashes) that a summary alone would hide
  if (!list.length) {
    const errs = lines.filter((l) => /^\s*(\w*Error|Exception|panic|fatal|Traceback|error\[)/.test(l) && !VENDOR_RE.test(l)).slice(0, 6);
    for (const e of errs) out.push(cut(e.trim(), 260));
  }
  return out;
}

// ---------------------------------------------------------------- compiler / type / lint diagnostics
const DIAG_RES = [
  /^(?<file>[^\s(:][^(]*?)\((?<line>\d+),(?<col>\d+)\):\s*(?<sev>error|warning)\s+(?<code>TS\d+):\s*(?<msg>.*)$/,                // tsc
  /^(?<file>\S+?):(?<line>\d+):(?<col>\d+)\s+-\s+(?<sev>error|warning)\s+(?<code>TS\d+):\s*(?<msg>.*)$/,                         // tsc --pretty
  /^\s*(?<file>\S+?):(?<line>\d+):(?<col>\d+)\s+-\s+(?<sev>error|warning):\s*(?<msg>.*?)(?:\s+\((?<code>report\w+)\))?$/,      // pyright
  /^(?<file>\S+?):(?<line>\d+):(?<col>\d+):\s+(?<code>[A-Z]{1,4}\d{2,5})\s+(?<msg>.*)$/,                                         // ruff, flake8, pycodestyle
  /^(?<file>\S+?):(?<line>\d+):(?:(?<col>\d+):)?\s*(?<sev>error|warning|fatal error):\s*(?<msg>.*?)(?:\s+\[(?<code>[\w.-]+)\])?$/, // mypy, gcc, clang, swiftc
  /^(?<file>\S+\.go):(?<line>\d+):(?<col>\d+):\s+(?<msg>.*)$/,                                                                    // go build / vet
  /^(?<file>\S+\.(?:java|kt|kts|scala)):(?<line>\d+):\s*(?<sev>error|warning):\s*(?<msg>.*)$/,                                    // javac
  /^(?<sev>e|w):\s+(?:file:\/\/)?(?<file>\S+\.kts?):(?<line>\d+):(?<col>\d+)\s+(?<msg>.*)$/,                                      // kotlinc
  /^(?<file>\S+\.cs)\((?<line>\d+),(?<col>\d+)\):\s*(?<sev>error|warning)\s+(?<code>CS\d+):\s*(?<msg>.*?)(?:\s+\[.*\])?$/,       // dotnet
];
const RUST_HEAD = /^(?<sev>error|warning)(?:\[(?<code>E\d+)\])?: (?<msg>.+)$/;
const RUST_LOC = /^\s*--> (?<file>\S+?):(?<line>\d+):(?<col>\d+)/;
const DIAG_SUMMARY = /^(Found \d+ errors?|Found \d+ error|\d+ errors? (found|generated)|error: could not compile|Success: no issues|All checks passed|Compilation failed|BUILD (FAILED|SUCCESSFUL)|Build (FAILED|succeeded)|\s*\d+ Error\(s\)|\s*\d+ Warning\(s\)|warning: `.+` \(.+\) generated \d+ warnings?|Found \d+ errors? in \d+ files?)/i;

function diagFacts(lines, cwd) {
  const items = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    let m = null;
    for (const r of DIAG_RES) { m = l.match(r); if (m) break; }
    if (m) { const g = m.groups; items.push({ file: rel(g.file, cwd), line: +g.line, col: g.col ? +g.col : null, sev: /^w/i.test(g.sev || '') ? 'warning' : 'error', code: g.code || '', msg: (g.msg || '').trim() }); continue; }
    const r = l.match(RUST_HEAD);
    if (r && !/^error: (could not compile|aborting)/.test(l)) {
      for (let j = i + 1; j < Math.min(lines.length, i + 4); j++) { const lm = lines[j].match(RUST_LOC); if (lm) { items.push({ file: rel(lm.groups.file, cwd), line: +lm.groups.line, col: +lm.groups.col, sev: r.groups.sev, code: r.groups.code || '', msg: r.groups.msg.trim() }); break; } }
    }
  }
  return items;
}

function renderDiag(items, lines, { maxGroups = 14, maxLocs = 16 } = {}) {
  const groups = new Map();
  for (const it of items) {
    const key = `${it.sev}|${it.code || it.msg.replace(/'[^']*'|"[^"]*"|`[^`]*`/g, '_').replace(/\d+/g, '#')}`;
    if (!groups.has(key)) groups.set(key, { sev: it.sev, code: it.code, msgs: new Set(), locs: [] });
    const g = groups.get(key); g.msgs.add(it.msg); g.locs.push(it);
  }
  const ordered = [...groups.values()].sort((a, b) => (a.sev === b.sev ? b.locs.length - a.locs.length : a.sev === 'error' ? -1 : 1));
  const errs = items.filter((i) => i.sev === 'error').length; const warns = items.length - errs;
  const files = new Set(items.map((i) => i.file)).size;
  const out = [`diagnostics: ${errs} error(s), ${warns} warning(s) in ${files} file(s)`];
  for (const s of lines.filter((l) => DIAG_SUMMARY.test(l.trim())).slice(0, 3)) out.push(cut(s.trim(), 200));
  ordered.slice(0, maxGroups).forEach((g) => {
    const msgs = [...g.msgs];
    out.push(`${g.sev} ${g.code ? g.code + ' ' : ''}×${g.locs.length}: ${cut(msgs[0], 200)}${msgs.length > 1 ? ` (+${msgs.length - 1} similar)` : ''}`);
    const byFile = new Map();
    for (const it of g.locs) { if (!byFile.has(it.file)) byFile.set(it.file, []); byFile.get(it.file).push(`${it.line}${it.col ? ':' + it.col : ''}`); }
    let shown = 0; const parts = [];
    for (const [f, ls] of byFile) { if (shown >= maxLocs) break; const take = ls.slice(0, maxLocs - shown); shown += take.length; parts.push(`${f}:${take.join(',')}`); }
    const rest = g.locs.length - shown;
    out.push(`  at ${parts.join('; ')}${rest > 0 ? ` (+${rest} more)` : ''}`);
  });
  if (ordered.length > maxGroups) out.push(`+${ordered.length - maxGroups} more kinds: ${ordered.slice(maxGroups).map((g) => `${g.code || cut([...g.msgs][0], 40)}×${g.locs.length}`).join(', ')}`);
  return out;
}

// ---------------------------------------------------------------- eslint (stylish) and similar file-grouped linters
const ESL_ENTRY = /^\s+(\d+):(\d+)\s+(error|warning)\s+(.+?)\s{2,}([@\w/.-]+)\s*$/;
const ESL_FILE = /^((?:[A-Za-z]:)?[\\/]?(?:[\w@.~+\-[\]()]+[\\/])*[\w@.+\-[\]()]+\.\w+)$/;
function eslintItems(lines, cwd) {
  const items = []; let file = null;
  for (const l of lines) {
    if (ESL_FILE.test(l.trim()) && !/^\s/.test(l)) { file = rel(l.trim(), cwd); continue; }
    const m = l.match(ESL_ENTRY);
    if (m && file) items.push({ file, line: +m[1], col: +m[2], sev: m[3], code: m[5], msg: m[4].trim() });
  }
  return items;
}

// ---------------------------------------------------------------- installs and builds
const INSTALL_NOISE = /^(\s*(Collecting|Downloading|Using cached|Requirement already satisfied|Installing collected packages|Attempting uninstall|Found existing installation|Uninstalling|Successfully uninstalled|Building wheels? for|Created wheel|Stored in directory|Preparing metadata|Getting requirements|Installing build dependencies|Building wheel|Obtaining|Resolved \d+ packages|Prepared \d+ packages|Downloaded|Fetched|Unpacking|Selecting previously|Preparing to unpack|Setting up|Processing triggers|Reading package lists|Building dependency tree|Reading state information|Get:\d+|Hit:\d+|Ign:\d+|Progress:|Packages: \+|Lockfile is up to date|Already up to date|Done in|Progress: resolved|\s+[+-] \S+ [\d.]+))|^(npm|pnpm|yarn) (notice|info)\b|^\s*[|\\/\-]\s*$|[█▓▒░]{3,}|\d+(\.\d+)?\s*[kKMG]i?B\/s|^\s*━+/;
function renderInstall(lines) {
  const out = []; let deprecated = 0; const depNames = [];
  for (const l of lines) {
    const t = l.trim(); if (!t) continue;
    const dep = t.match(/^(?:npm warn|npm WARN|warning) deprecated ([^:@\s]+@?[^:\s]*)/i);
    if (dep) { deprecated++; if (depNames.length < 6) depNames.push(dep[1]); continue; }
    if (INSTALL_NOISE.test(l)) continue;
    const si = t.match(/^Successfully installed (.+)$/);
    if (si) { const pk = si[1].split(/\s+/); out.push(`Successfully installed ${pk.length} package(s): ${cut(pk.join(' '), 260)}`); continue; }
    out.push(t);
  }
  if (deprecated) out.push(`(${deprecated} deprecation warning(s): ${depNames.join(', ')}${deprecated > depNames.length ? ', …' : ''})`);
  return out;
}
const BUILD_NOISE = /^\s*(Attention: Next\.js now collects|This information is used to shape|You can learn more, including how to opt-out|https:\/\/nextjs\.org\/telemetry|Generating static pages|Collecting page data|Collecting build traces|Creating an optimized|Finalizing page optimization|Linting and checking validity|transforming|rendering chunks|computing gzip size|Compiling\s|Checking validity|info\s+-\s+(Collecting|Generating|Creating|Finalizing)|[⠁-⣿]|\[=*>?\s*\]|\d+%\s|\.{3}$)/i;
const VITE_ASSET = /^\s*(\S+\.(?:js|mjs|css|html|map|svg|png|woff2?|json))\s+([\d.,]+)\s*(kB|KB|MB|B)\b(.*)$/;
const ROUTE_ROW = /^\s*[┌├└│]\s/;
function renderBuild(lines) {
  const out = []; const assets = []; const routes = [];
  for (const l of lines) {
    if (!l.trim() || BUILD_NOISE.test(l)) continue;
    const a = l.match(VITE_ASSET); if (a) { assets.push({ f: a[1], size: parseFloat(a[2].replace(',', '')) * (a[3] === 'MB' ? 1024 : a[3] === 'B' ? 1 / 1024 : 1), raw: l.trim() }); continue; }
    if (ROUTE_ROW.test(l)) { routes.push(l.trim()); continue; }
    out.push(l.trim());
  }
  if (routes.length) {
    if (routes.length <= 12) out.push(...routes);
    else { const kinds = {}; for (const r of routes) { const k = (r.match(/[○●ƒλ◐]/) || ['·'])[0]; kinds[k] = (kinds[k] || 0) + 1; } out.push(`routes: ${routes.length} (${Object.entries(kinds).map(([k, n]) => `${k} ${n}`).join(', ')}); first: ${routes.slice(0, 4).map((r) => r.replace(/^[┌├└│]\s*/, '')).join(' | ')}`); }
  }
  if (assets.length) {
    const top = [...assets].sort((x, y) => y.size - x.size).slice(0, 4);
    out.push(`assets: ${assets.length} file(s); largest: ${top.map((t) => cut(t.raw.replace(/\s{2,}/g, ' '), 110)).join(' | ')}`);
  }
  return out;
}

// ---------------------------------------------------------------- generic (location-aware dedupe)
// Error lines (and the line after each), the first lines and the tail; lines that differ only by location or numbers
// are grouped with their locations listed, never silently collapsed.
export function generic(lines, { maxLines = 28, width = 240 } = {}) {
  const ls = lines.map((l) => l.trimEnd()).filter((l) => l.trim() && !NOISE_RE.test(l) && !/^(A complete log of this run|For a full report see)/.test(l.trim()));
  if (!ls.length) return [];
  const prio = new Map(); const set = (i, p) => { if (!prio.has(i) || prio.get(i) > p) prio.set(i, p); };
  ls.forEach((l, i) => { if (ERR_RE.test(l)) { set(i, 0); if (i + 1 < ls.length && !ERR_RE.test(ls[i + 1])) set(i + 1, 1); } });
  for (let i = 0; i < Math.min(3, ls.length); i++) set(i, 3);
  for (let i = Math.max(0, ls.length - 6); i < ls.length; i++) set(i, 2);
  const groups = new Map(); const order = [];
  ls.forEach((l, i) => {
    const hasLoc = HAS_LOC.test(l); const key = (hasLoc ? l.replace(LOC_RE_G, '§') : l).replace(/\d+/g, '#').trim();
    if (!groups.has(key)) { groups.set(key, { i, line: l, locs: [], n: 0, p: Infinity }); order.push(key); }
    const g = groups.get(key); g.n++; if (prio.has(i)) g.p = Math.min(g.p, prio.get(i)); if (hasLoc) for (const m of l.match(LOC_RE_G) || []) g.locs.push(m);
  });
  const all = order.map((k) => groups.get(k)).filter((g) => g.p !== Infinity);
  const keep = new Set([...all].sort((a, b) => a.p - b.p || a.i - b.i).slice(0, maxLines));
  const out = all.filter((g) => keep.has(g)).map((g) => {
    const line = g.line.length > width ? g.line.slice(0, width - 1) + '…' : g.line;
    if (g.n === 1) return line;
    const more = [...new Set(g.locs.slice(1))]; const shown = more.slice(0, 12);
    return `${line}  (×${g.n}${shown.length ? `; also at ${shown.join(', ')}${more.length > shown.length ? `, +${more.length - shown.length}` : ''}` : ''})`;
  });
  const dropped = ls.length - [...keep].reduce((n, g) => n + g.n, 0);
  if (dropped > 0) out.push(`(+${dropped} more lines in the log)`);
  return out;
}

// ---------------------------------------------------------------- dispatcher
const TEST_CMD = /\bnode\s+(?:--\S+\s+)*--test\b|\b(vitest|jest|mocha|ava|playwright test|pytest|py\.test|unittest|go test|cargo (test|nextest)|dotnet test|mvn\b.*\btest|gradle\w*\s.*\btest|phpunit|pest|rspec|npm (run )?test|pnpm (run )?test|yarn (run )?test|bun test|deno test)\b/;
const DIAG_CMD = /\b(tsc|vue-tsc|mypy|pyright|ruff|flake8|pylint|go (build|vet)|cargo (build|check|clippy)|rustc|javac|kotlinc|dotnet build|swiftc|gcc|g\+\+|clang|typecheck|type-check|check-types)\b/;
const LINT_CMD = /\b(eslint|next lint|biome|oxlint|lint)\b/;
const INSTALL_CMD = /\b(npm (i|install|ci|add)|pnpm (i|install|add)|yarn( install| add)?$|yarn (install|add)|bun (i|install|add)|pip3? install|uv (pip install|sync|add)|poetry (install|add)|pipenv install|composer (install|require)|bundle install|cargo fetch|go mod (download|tidy)|apt(-get)? install|brew install)\b/;
const BUILD_CMD = /\b(next build|vite build|webpack|rollup|esbuild|tsup|parcel build|astro build|nuxt build|remix build|expo export|npm run build|pnpm (run )?build|yarn build|bun run build|docker (build|compose build)|gradle\w* (build|assemble)|mvn (package|install|compile))\b/;

export function detectFamily(cmd = '', lines = []) {
  const c = String(cmd);
  const sample = lines.length > 4000 ? [...lines.slice(0, 1500), ...lines.slice(-2500)] : lines;
  const has = (re, n = 1) => { let k = 0; for (const l of sample) if (re.test(l) && ++k >= n) return true; return false; };
  if (TEST_CMD.test(c) || has(/^\s*(Test Files|Test Suites|Tests:)\s/) || has(/^=+ (FAILURES|ERRORS) =+$|short test summary info/) || has(/^(---|===) (FAIL|RUN|PASS):? /, 2) || has(/^---- .+ stdout ----$/)
    || sample.some((l) => SUMMARY_RES.some((r) => r.test(l)) && /\b(pass|fail|ok|test)/i.test(l))) return 'tests';
  if (has(ESL_ENTRY, 2)) return 'lint';
  for (const r of DIAG_RES) if (has(r, 2)) return 'diag';
  if (has(RUST_LOC, 2)) return 'diag';
  if (DIAG_CMD.test(c)) return 'diag';
  if (LINT_CMD.test(c)) return 'lint';
  if (INSTALL_CMD.test(c)) return 'install';
  if (BUILD_CMD.test(c) || has(/Compiled successfully|Failed to compile|✓ built in|Route \((app|pages)\)|webpack compiled/)) return 'build';
  return 'generic';
}

/**
 * squeeze(text, { cmd, cwd, budget, family }) -> { text, family, before, after }
 * budget: soft character cap for the result (default 2600).
 */
export function squeeze(text, { cmd = '', cwd = '', budget = 2600, family } = {}) {
  const raw = String(text ?? '');
  const lines = cleanLines(raw);
  const fam = family || detectFamily(cmd, lines);
  let out = null;
  try {
    if (fam === 'tests') out = renderTests(lines, { cwd });
    else if (fam === 'diag') { const items = diagFacts(lines, cwd); out = items.length ? renderDiag(items, lines) : null; }
    else if (fam === 'lint') { const items = eslintItems(lines, cwd); const d = items.length ? items : diagFacts(lines, cwd); if (d.length) { out = renderDiag(d, lines); const sum = lines.filter((l) => /^\s*✖ \d+ problems?|potentially fixable|^Found \d+ errors?|^All checks passed/.test(l)).map((l) => l.trim()); if (sum.length) out.splice(1, 0, ...sum.slice(0, 2)); } }
    else if (fam === 'install') out = renderInstall(lines);
    else if (fam === 'build') { out = renderBuild(lines); if (out.length > 40) out = generic(out, { maxLines: 30 }); }
    if (out && fam === 'tests' && !out.some((l) => /^(✗|\+\d+ more failing|FAILED)/.test(l))) {
      // no failure blocks recognized: keep the summary and add the error lines a generic pass finds
      const extra = generic(lines.filter((l) => !PASS_RE.test(l)), { maxLines: 16 }).filter((l) => !out.includes(l));
      if (out.length <= 1 && extra.length && !/\b0 failed|\bpassed\b(?!.*failed)/.test(out[0] || '')) out = [...out, ...extra];
    }
  } catch { out = null; }
  if (!out || !out.length) out = generic(lines);
  let res = out.join('\n');
  if (res.length > budget) {
    const kept = []; let n = 0;
    for (const l of out) { if (n + l.length + 1 > budget - 60) break; kept.push(l); n += l.length + 1; }
    res = kept.join('\n') + `\n(+${out.length - kept.length} more lines in the log)`;
  }
  return { text: res, family: fam, before: raw.length, after: res.length };
}
