#!/usr/bin/env node
// Regression hunter: finds the first commit where a command starts failing, with `git bisect run`.
// It works in a temporary git worktree, so your checkout, branch, index, uncommitted files and bisect state are never
// touched, and the worktree is removed even when the run fails. Dependency folders are symlinked, never copied.
// Usage: node bisect.mjs [dir] --good <ref> [--bad HEAD] [--cmd "<command>"] [--keep test/repro.test.js] [--timeout 120]
//        [--timeout-as skip|bad] [--json]
//   --cmd   exit 0 = good, any other exit = bad (default: the project's test command). Exit 125 skips a commit.
//   --keep  files copied from your working tree into every tested commit (a new repro test that old commits lack)
//   --timeout-as  what a step that runs past --timeout counts as (default skip)
// Verdict: PASS (first bad commit found) · NOT_RUN(no_git | bad_ref | good_fails | bad_passes | no_runner | inconclusive)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, findRoot, runSync, runAsync, stripAnsi, compress, detectTestCmd, testEnv, PASS, NOT_RUN, verdict, fmtVerdict } from './_lib.mjs';

const SELF = fileURLToPath(import.meta.url);
const a = parseArgs(process.argv.slice(2), ['json', '__step']);
const timeoutMs = Number(a.timeout || 120) * 1000;
const keep = a.keep ? String(a.keep).split(',').map((s) => s.trim()).filter(Boolean) : [];

// ---------- one bisect step (called by `git bisect run`) ----------
// Maps the user's command to git's contract: 0 good, 1 bad, 125 skip, 128 abort. Restores kept files afterwards
// so the next checkout never meets a local change.
async function step() {
  const cwd = process.cwd();
  const src = String(a.src || '');
  const restore = [];
  for (const f of keep) {
    const dst = path.join(cwd, f);
    const tracked = runSync('git', ['ls-files', '--error-unmatch', f], { cwd }).status === 0;
    restore.push({ f, dst, tracked });
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(path.join(src, f), dst);
  }
  let code;
  try {
    const r = await runAsync(String(a.cmd), [], { cwd: path.join(cwd, String(a.rel || '')), shellLine: true, timeoutMs, env: testEnv() });
    // The end of the command's output, so a failing end check (good_fails, bad_passes) shows why.
    try { fs.writeSync(1, compress(stripAnsi(r.out || ''), { maxLines: 8, tail: 3 }).join('\n') + '\n'); } catch {}
    if (r.spawnError) code = 128;
    else if (r.timedOut) code = a['timeout-as'] === 'bad' ? 1 : 125;
    else if (r.code === 0) code = 0;
    else if (r.code === 125) code = 125;
    else code = 1; // signals and codes above 127 would make git abort the whole bisect
  } finally {
    for (const k of restore) {
      if (k.tracked) runSync('git', ['checkout', '--quiet', 'HEAD', '--', k.f], { cwd });
      else { try { fs.unlinkSync(k.dst); } catch {} }
    }
  }
  process.exit(code);
}

async function main() {
  const root = path.resolve(a._[0] || findRoot());
  const out = (v, extra = {}) => {
    if (a.json) console.log(JSON.stringify({ verdict: v, ...extra }));
    else {
      console.log(`bisect: ${fmtVerdict(v)}${v.detail ? ' · ' + v.detail : ''}`);
      if (extra.commit) {
        console.log(`  first bad: ${extra.commit.sha.slice(0, 12)} ${extra.commit.subject} (${extra.commit.author}, ${extra.commit.date})`);
        if (extra.commit.files.length) console.log(`  files: ${extra.commit.files.slice(0, 12).join(', ')}${extra.commit.files.length > 12 ? ', …' : ''}`);
        console.log(`  next: git show ${extra.commit.sha.slice(0, 12)} — read the diff, write the failing test, then fix (modes/fix.md)`);
      }
      if (extra.candidates) console.log(`  candidates: ${extra.candidates.join(' ')}`);
      if (extra.tail) console.log(extra.tail.split('\n').map((l) => '    ' + l).join('\n'));
    }
    process.exit(v.state === PASS ? 0 : 2);
  };
  const git = (args, cwd = root) => runSync('git', args, { cwd });
  if (git(['rev-parse', '--is-inside-work-tree']).status !== 0) out(verdict(NOT_RUN, 'no_git', 'bisect needs a git repository'));
  if (!a.good) out(verdict(NOT_RUN, 'bad_ref', 'pass --good <ref>: a commit, tag or branch where the command still passed'));
  const sha = (ref) => { const r = git(['rev-parse', '--verify', '--quiet', String(ref) + '^{commit}']); return r.status === 0 ? r.stdout.trim() : null; };
  const good = sha(a.good), bad = sha(a.bad || 'HEAD');
  if (!good) out(verdict(NOT_RUN, 'bad_ref', `--good "${a.good}" is not a commit`));
  if (!bad) out(verdict(NOT_RUN, 'bad_ref', `--bad "${a.bad || 'HEAD'}" is not a commit`));
  if (git(['merge-base', '--is-ancestor', good, bad]).status !== 0) out(verdict(NOT_RUN, 'bad_ref', 'the good commit is not an ancestor of the bad one'));
  const cmd = a.cmd ? String(a.cmd) : detectTestCmd(root);
  if (!cmd) out(verdict(NOT_RUN, 'no_runner', 'no test command found: pass --cmd "<command that fails on the bad commit>"'));
  const top = git(['rev-parse', '--show-toplevel']).stdout.trim();
  const rel = path.relative(top, root).replace(/\\/g, '/');
  for (const f of keep) if (!fs.existsSync(path.join(top, f))) out(verdict(NOT_RUN, 'bad_ref', `--keep file not found: ${f} (paths are from the repository root)`));

  const wt = fs.mkdtempSync(path.join(os.tmpdir(), 'ultron-bisect-'));
  let added = false;
  const cleanup = () => {
    if (added) { git(['bisect', 'reset', '--quiet'], wt); git(['worktree', 'remove', '--force', wt], top); }
    try { fs.rmSync(wt, { recursive: true, force: true }); } catch {}
    git(['worktree', 'prune'], top);
  };
  process.on('exit', cleanup);
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(130));
  const add = git(['worktree', 'add', '--detach', '--quiet', wt, bad], top);
  if (add.status !== 0) out(verdict(NOT_RUN, 'inconclusive', 'could not create a worktree: ' + (add.stderr || '').trim().split('\n')[0]));
  added = true;
  const wtRoot = path.join(wt, rel);
  // From the package folder and, in a monorepo with hoisted node_modules, from the repository top.
  for (const [from, to] of rel ? [[root, wtRoot], [top, wt]] : [[root, wtRoot]]) for (const d of ['node_modules', '.venv', 'venv', 'vendor', '.dart_tool', 'Pods']) {
    const s = path.join(from, d), t = path.join(to, d);
    if (fs.existsSync(s) && !fs.existsSync(t)) { try { fs.symlinkSync(s, t, 'junction'); } catch {} }
  }
  // The symlinks stay untracked; git checkout and git bisect only refuse untracked files a commit would overwrite.

  const stepArgs = [SELF, '--__step', '--cmd', cmd, '--src', top, '--rel', rel, '--timeout', String(timeoutMs / 1000), '--timeout-as', a['timeout-as'] === 'bad' ? 'bad' : 'skip', ...(keep.length ? ['--keep', keep.join(',')] : [])];
  const probe = async (ref) => {
    git(['checkout', '--quiet', '--detach', ref], wt);
    const r = await runAsync(process.execPath, stepArgs, { cwd: wt, timeoutMs: timeoutMs + 30_000 });
    return { code: r.code, tail: compress(stripAnsi(r.out || ''), { maxLines: 8, tail: 3 }).join('\n') };
  };
  // Check both ends first: a bisect between two passing or two failing commits names a random commit.
  const g = await probe(good);
  if (g.code !== 0) out(verdict(NOT_RUN, 'good_fails', `the command does not pass on --good ${String(a.good)} (${g.code === 125 ? 'skipped: timed out or exit 125' : 'exit ' + g.code}); pick an older good commit or pass --keep for a repro test that old commits lack`), { cmd, tail: g.tail });
  const b = await probe(bad);
  if (b.code === 0) out(verdict(NOT_RUN, 'bad_passes', `the command passes on ${String(a.bad || 'HEAD')}: nothing to hunt (the failure may be in uncommitted changes)`), { cmd, tail: b.tail });

  git(['checkout', '--quiet', '--detach', bad], wt);
  const s = git(['bisect', 'start', bad, good], wt);
  if (s.status !== 0) out(verdict(NOT_RUN, 'inconclusive', 'git bisect start failed: ' + (s.stderr || '').trim().split('\n')[0]));
  const count = Number(git(['rev-list', '--count', `${good}..${bad}`]).stdout.trim()) || 1;
  const steps = Math.ceil(Math.log2(count + 1)) + 4;
  const r = await runAsync('git', ['bisect', 'run', process.execPath, ...stepArgs], { cwd: wt, timeoutMs: steps * (timeoutMs + 30_000) });
  const text = stripAnsi(r.out || '');
  const found = text.match(/^([0-9a-f]{40}) is the first bad commit/m);
  if (!found) {
    const cands = [...text.matchAll(/^([0-9a-f]{40})$/gm)].map((m) => m[1].slice(0, 12));
    const why = /only 'skip'ped commits left/.test(text) ? 'skipped commits hide the answer' : r.timedOut ? 'bisect ran out of time' : 'git bisect did not name a commit';
    out(verdict(NOT_RUN, 'inconclusive', why), { cmd, candidates: cands.length ? cands : undefined, tail: compress(text, { maxLines: 10, tail: 4 }).join('\n') });
  }
  const c = found[1];
  const info = git(['show', '-s', '--format=%s%n%an%n%ad', '--date=short', c]).stdout.split('\n');
  const files = git(['diff-tree', '--no-commit-id', '--name-only', '-r', c]).stdout.split('\n').filter(Boolean);
  const tested = (text.match(/^running /gm) || []).length;
  out(verdict(PASS, null, `first bad commit ${c.slice(0, 12)} after ${tested + 2} runs over ${count} commits`), { cmd, commit: { sha: c, subject: info[0], author: info[1], date: info[2], files } });
}

if (a.__step) step(); else if (process.argv[1] && path.resolve(process.argv[1]) === SELF) main();
