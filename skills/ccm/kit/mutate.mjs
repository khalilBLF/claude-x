#!/usr/bin/env node
// Mutation testing on the lines you changed: are the tests strong enough to notice a wrong version of your code?
// Coverage says a line ran; a mutant says a test would fail if that line were wrong. Each mutant makes one small,
// plausible bug on a changed line (>= becomes >, && becomes ||, a condition is negated, a return value is dropped,
// a 0 becomes 1) and runs the tests. A killed mutant is caught by a test; a surviving mutant is a bug the tests miss.
// Everything runs in a temporary git worktree with your uncommitted changes copied in, so your files are never edited.
// Languages: JavaScript/TypeScript, Python, Go (operators are matched with spaces around them, so generics, JSX
// and arrows are left alone; strings and comments are masked first).
// Usage: node mutate.mjs [dir] [--base HEAD] [--files src/a.ts,src/b.py] [--cmd "<test command>"] [--max 25]
//        [--timeout <s>] [--min-score 80] [--json]
//   --base  diff base for "changed lines" (default HEAD: uncommitted work; use main for a branch)
//   --cmd   the test command (default: the project's test command, see detectTestCmd in _lib.mjs)
// Verdict: PASS (score >= --min-score) · FAIL(survivors) · NOT_RUN(no_git | no_changes | not_applicable | no_runner |
//          baseline_red | unavailable | empty | worktree) — never treated as green.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, findRoot, runSync, runAsync, stripAnsi, compress, detectTestCmd, testEnv, testRunVerdict, PASS, FAIL, NOT_RUN, verdict, fmtVerdict } from './_lib.mjs';

const TEST_RE = /(\.|\/)(test|spec)s?\.[a-z]+$|(^|\/)(__tests__|tests?|e2e|spec|testdata|fixtures?)\/|(^|\/)test_[^/]+\.py$|_test\.(py|go)$|(^|\/)conftest\.py$/i;
export const langOf = (f) => /\.(m?[jt]sx?|cjs|cts|mts)$/i.test(f) ? 'js' : /\.py$/i.test(f) ? 'py' : /\.go$/i.test(f) ? 'go' : null;

// Replace string literal contents and comments with \0 so operator regexes never match inside them.
// Positions are kept, so a match index maps straight back to the original line.
export function maskLine(line, lang) {
  let out = '', q = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '\\') { out += '\0\0'; i++; continue; }
      if (c === q) { q = null; out += c; continue; }
      out += '\0'; continue;
    }
    if (c === '"' || c === "'" || (c === '`' && lang !== 'py')) { q = c; out += c; continue; }
    if ((lang !== 'py' && c === '/' && line[i + 1] === '/') || (lang === 'py' && c === '#')) { out += '\0'.repeat(line.length - i); break; }
    out += c;
  }
  return out;
}

// Mutation operators: [name, regex on the masked line, replacement, languages].
const OPS = [
  ['equality', / (===|!==|==|!=) /g, (m) => ({ ' === ': ' !== ', ' !== ': ' === ', ' == ': ' != ', ' != ': ' == ' })[m], ['js', 'py', 'go']],
  ['boundary', / (<=|>=|<|>) /g, (m) => ({ ' < ': ' <= ', ' <= ': ' < ', ' > ': ' >= ', ' >= ': ' > ' })[m], ['js', 'py', 'go']],
  ['logic', / (&&|\|\|) /g, (m) => (m === ' && ' ? ' || ' : ' && '), ['js', 'go']],
  ['logic', / (and|or) /g, (m) => (m === ' and ' ? ' or ' : ' and '), ['py']],
  ['arithmetic', / (\+|-) (?!=)/g, (m) => (m === ' + ' ? ' - ' : ' + '), ['js', 'py', 'go']],
  ['boolean', /\b(true|false)\b/g, (m) => (m === 'true' ? 'false' : 'true'), ['js', 'go']],
  ['boolean', /\b(True|False)\b/g, (m) => (m === 'True' ? 'False' : 'True'), ['py']],
  ['constant', /(?<![\w.$])(0|1)(?![\w.])/g, (m) => (m === '0' ? '1' : '0'), ['js', 'py', 'go']],
];

// Every mutant of one line: [{ op, col, from, to, text }]. Lines that are imports, declarations of types or pure
// punctuation are skipped.
export function mutantsFor(line, lang) {
  const t = line.trim();
  if (!t || /^(import|export\s+(type|interface)|from\s+\S+\s+import|package|type|interface|#|\/\/|\*|\/\*|"""|''')/.test(t)) return [];
  if (/"""|'''/.test(line)) return [];
  const masked = maskLine(line, lang);
  const res = [];
  // Negate a whole condition first: the strongest single change.
  let m;
  if (lang === 'js' && (m = masked.match(/^(\s*(?:\}\s*else\s+)?if\s*\()(.*)(\)\s*\{?\s*)$/)) && balanced(masked.slice(m[1].length, masked.length - m[3].length))) {
    res.push({ op: 'negate', col: m[1].length, text: m[1] + '!(' + line.slice(m[1].length, line.length - m[3].length) + ')' + m[3] });
  } else if (lang === 'py' && (m = masked.match(/^(\s*(?:el)?if\s+)(.+?)(:\s*)$/))) {
    res.push({ op: 'negate', col: m[1].length, text: m[1] + 'not (' + line.slice(m[1].length, line.length - m[3].length) + ')' + m[3] });
  } else if (lang === 'go' && (m = masked.match(/^(\s*(?:\}\s*else\s+)?if\s+)([^;{]+?)(\s*\{\s*)$/))) {
    res.push({ op: 'negate', col: m[1].length, text: m[1] + '!(' + line.slice(m[1].length, line.length - m[3].length) + ')' + m[3] });
  }
  // Drop a return value (not in Go: the result would not compile and would only inflate the score).
  if (lang === 'js' && (m = masked.match(/^(\s*return\s+)([^;]+?)(;?\s*)$/)) && !/^(undefined|null)$/.test(m[2].trim())) {
    res.push({ op: 'return', col: m[1].length, text: m[1] + 'undefined' + line.slice(line.length - m[3].length) });
  } else if (lang === 'py' && (m = masked.match(/^(\s*return\s+)(.+?)(\s*)$/)) && m[2].trim() !== 'None') {
    res.push({ op: 'return', col: m[1].length, text: m[1] + 'None' + m[3] });
  }
  for (const [op, re, rep, langs] of OPS) {
    if (!langs.includes(lang)) continue;
    for (const mm of masked.matchAll(re)) {
      const from = mm[0], to = rep(from);
      if (to === undefined) continue;
      res.push({ op, col: mm.index, from: from.trim(), to: to.trim(), text: line.slice(0, mm.index) + to + line.slice(mm.index + from.length) });
    }
  }
  return res;
}
function balanced(s) { let d = 0; for (const c of s) { if (c === '(') d++; else if (c === ')' && --d < 0) return false; } return d === 0; }

// Changed line numbers per file from `git diff -U0` (new-file side).
export function changedLines(diff) {
  const map = new Map(); let file = null;
  for (const l of diff.split('\n')) {
    if (l.startsWith('+++ ')) { file = l === '+++ /dev/null' ? null : l.slice(4).replace(/^b\//, ''); continue; }
    const h = l.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/);
    if (h && file) {
      const start = Number(h[1]), n = h[2] === undefined ? 1 : Number(h[2]);
      if (!map.has(file)) map.set(file, new Set());
      for (let i = 0; i < n; i++) map.get(file).add(start + i);
    }
  }
  return map;
}

// Spread the budget: round-robin over lines, strongest operator of each line first.
const RANK = ['negate', 'boundary', 'equality', 'logic', 'return', 'boolean', 'arithmetic', 'constant'];
export function pick(all, max) {
  const byLine = new Map();
  for (const m of all) { const k = m.file + ':' + m.line; if (!byLine.has(k)) byLine.set(k, []); byLine.get(k).push(m); }
  for (const l of byLine.values()) l.sort((x, y) => RANK.indexOf(x.op) - RANK.indexOf(y.op));
  const lists = [...byLine.values()], out = [];
  for (let round = 0; out.length < max && lists.some((l) => l.length > round); round++) for (const l of lists) if (l[round] && out.length < max) out.push(l[round]);
  return out;
}

async function main() {
  const a = parseArgs(process.argv.slice(2), ['json']);
  const root = path.resolve(a._[0] || findRoot());
  const base = String(a.base || 'HEAD');
  const max = Math.max(1, Number(a.max || 25));
  const minScore = Number(a['min-score'] ?? 80);
  const out = (v, extra = {}) => {
    if (a.json) console.log(JSON.stringify({ verdict: v, ...extra }));
    else {
      console.log(`mutate: ${fmtVerdict(v)}${v.detail ? ' · ' + v.detail : ''}`);
      for (const s of (extra.survivors || []).slice(0, 20)) console.log(`  survived ${s.file}:${s.line} [${s.op}] ${s.before.trim().slice(0, 90)}  ->  ${s.after.trim().slice(0, 90)}`);
      if (extra.survivors && extra.survivors.length) console.log('  next: add a test that fails on each surviving version, or note why it is equivalent (same behaviour); then rerun');
      if (extra.tail) console.log(extra.tail.split('\n').map((l) => '    ' + l).join('\n'));
    }
    process.exit(v.state === PASS ? 0 : v.state === FAIL ? 1 : 2);
  };
  const git = (args, cwd = root) => runSync('git', args, { cwd });
  if (git(['rev-parse', '--is-inside-work-tree']).status !== 0) out(verdict(NOT_RUN, 'no_git', 'mutation testing of changed lines needs a git repository'));
  if (git(['rev-parse', '--verify', '--quiet', base + '^{commit}']).status !== 0) out(verdict(NOT_RUN, 'no_git', `base "${base}" is not a commit`));
  const top = git(['rev-parse', '--show-toplevel']).stdout.trim();
  const rel = path.relative(top, root).replace(/\\/g, '/');
  const only = a.files ? new Set(String(a.files).split(',').map((s) => s.trim().replace(/\\/g, '/')).map((f) => (rel ? rel + '/' + f : f))) : null;

  // Changed lines: diff against base plus whole untracked files.
  const lines = changedLines(git(['-c', 'core.quotePath=false', 'diff', '-U0', '--no-color', '--no-ext-diff', base, '--', '.'], top).stdout);
  for (const f of git(['-c', 'core.quotePath=false', 'ls-files', '--others', '--exclude-standard'], top).stdout.split('\n').filter(Boolean)) {
    if (!langOf(f)) continue;
    const n = fs.readFileSync(path.join(top, f), 'utf8').split('\n').length;
    lines.set(f, new Set(Array.from({ length: n }, (_, i) => i + 1)));
  }
  const all = [];
  for (const [f, set] of lines) {
    const lang = langOf(f);
    if (!lang || TEST_RE.test(f) || (only && !only.has(f)) || (rel && !f.startsWith(rel + '/')) || !fs.existsSync(path.join(top, f))) continue;
    const src = fs.readFileSync(path.join(top, f), 'utf8').split('\n');
    for (const ln of set) { const line = src[ln - 1]; if (line === undefined) continue; for (const m of mutantsFor(line, lang)) all.push({ file: f, line: ln, before: line, after: m.text, ...m }); }
  }
  if (!lines.size) out(verdict(NOT_RUN, 'no_changes', `no changed lines since ${base}: pass --base main (or the branch point) to test a committed change`));
  if (!all.length) out(verdict(NOT_RUN, 'not_applicable', 'no mutable JS/TS, Python or Go source lines among the changes (tests, config and docs are skipped)'));
  const chosen = pick(all, max);

  const cmd = a.cmd ? String(a.cmd) : detectTestCmd(root);
  if (!cmd) out(verdict(NOT_RUN, 'no_runner', 'no test command found: pass --cmd "<test command>"'));

  // Worktree at HEAD with the working tree's changes copied in (same code you have, separate files).
  const wt = fs.mkdtempSync(path.join(os.tmpdir(), 'ultron-mutate-'));
  let added = false;
  const cleanup = () => { if (added) git(['worktree', 'remove', '--force', wt], top); try { fs.rmSync(wt, { recursive: true, force: true }); } catch {} git(['worktree', 'prune'], top); };
  process.on('exit', cleanup);
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(130));
  const add = git(['worktree', 'add', '--detach', '--quiet', wt, 'HEAD'], top);
  if (add.status !== 0) out(verdict(NOT_RUN, 'worktree', (add.stderr || '').trim().split('\n')[0]));
  added = true;
  const dirty = [...git(['diff', '--name-only', 'HEAD'], top).stdout.split('\n'), ...git(['ls-files', '--others', '--exclude-standard'], top).stdout.split('\n')].filter(Boolean);
  for (const f of new Set(dirty)) {
    const s = path.join(top, f), d = path.join(wt, f);
    if (fs.existsSync(s)) { fs.mkdirSync(path.dirname(d), { recursive: true }); fs.copyFileSync(s, d); } else { try { fs.unlinkSync(d); } catch {} }
  }
  const wtRoot = path.join(wt, rel);
  // Installed dependencies are git-ignored: link them in, from the package folder and (monorepos with hoisted
  // node_modules) from the repository top.
  for (const [from, to] of rel ? [[root, wtRoot], [top, wt]] : [[root, wtRoot]]) for (const d of ['node_modules', '.venv', 'venv', 'vendor', 'target', '.dart_tool']) {
    const s = path.join(from, d), t = path.join(to, d);
    if (fs.existsSync(s) && !fs.existsSync(t)) { try { fs.symlinkSync(s, t, 'junction'); } catch {} }
  }

  const runTests = (timeoutMs) => runAsync(cmd, [], { cwd: wtRoot, shellLine: true, timeoutMs, env: testEnv() });
  const t0 = Date.now();
  const baseRun = await runTests(Number(a.timeout || 600) * 1000);
  const baseMs = Date.now() - t0;
  const bv = testRunVerdict(baseRun);
  const tail = compress(stripAnsi(baseRun.out || ''), { maxLines: 10, tail: 4 }).join('\n');
  if (bv.state === NOT_RUN && ['unavailable', 'empty'].includes(bv.reason)) out(verdict(NOT_RUN, bv.reason, bv.reason === 'empty' ? `"${cmd}" ran no test: a mutant can only be killed by a test that runs` : bv.detail), { cmd, tail });
  if (bv.state !== PASS) out(verdict(NOT_RUN, 'baseline_red', `the tests do not pass on your code as it is (${bv.state === FAIL ? bv.detail : bv.reason}, run in a clean worktree): fix them first, mutants only mean something against a green suite. If they pass in your folder, the worktree lacks a git-ignored file the tests need (.env.test, generated code, a build output)`), { cmd, tail });
  const stepMs = a.timeout ? Number(a.timeout) * 1000 : Math.max(30_000, baseMs * 3 + 5_000);

  const results = [];
  for (const m of chosen) {
    const file = path.join(wt, m.file);
    const orig = fs.readFileSync(file, 'utf8');
    const src = orig.split('\n'); src[m.line - 1] = m.after;
    fs.writeFileSync(file, src.join('\n'));
    let r;
    try { r = await runTests(stepMs); } finally { fs.writeFileSync(file, orig); }
    const status = r.timedOut ? 'killed_timeout' : r.code === 0 ? 'survived' : 'killed';
    results.push({ file: m.file, line: m.line, op: m.op, before: m.before, after: m.after, status, ms: r.ms });
  }
  const killed = results.filter((r) => r.status !== 'survived').length;
  const survivors = results.filter((r) => r.status === 'survived');
  const score = Math.round((killed / results.length) * 100);
  const extra = { cmd, base, score, killed, survived: survivors.length, total: results.length, candidates: all.length, survivors, results };
  const detail = `score ${score}% (${killed}/${results.length} mutants killed${all.length > results.length ? `, ${all.length - results.length} more not run: --max` : ''})`;
  if (score >= minScore) out(verdict(PASS, null, detail + (survivors.length ? `; ${survivors.length} survivor(s) to review` : '')), extra);
  out(verdict(FAIL, 'survivors', `${detail}, below --min-score ${minScore}`), extra);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
