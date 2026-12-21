#!/usr/bin/env node
// Quiet runner: run any noisy command, keep the full log on disk, print only what matters.
// Usage: node q.mjs [--name x] [--timeout 600] [--cwd dir] -- <command> [args...]
//        node q.mjs "npm i && npx prisma generate"      (one string = shell line)
// stdin is closed, so interactive prompts end instead of hanging. CI=1 makes most CLIs non-interactive.
import fs from 'node:fs';
import path from 'node:path';
import { quietEnv, ultronDir, relPath, slug, spawnCmd, spawnShell, killTree, secs, IS_WIN, NET_HINT, writeLog } from './_lib.mjs';
import { squeeze, detectFamily, cleanLines } from './_squeeze.mjs';

// q's own options come first; everything from the first non-option word (or after --) is the command,
// so the command's own --flags are never eaten. "--" is optional (PowerShell may drop it).
const argv = process.argv.slice(2); const a = {}; let i = 0;
for (; i < argv.length; i++) {
  if (argv[i] === '--') { i++; break; }
  const m = argv[i].match(/^--(name|timeout|cwd)(?:=(.*))?$/);
  if (!m) break;
  a[m[1]] = m[2] !== undefined ? m[2] : argv[++i];
}
const words = argv.slice(i);
if (!words || !words.length) { console.log('usage: node q.mjs [--name x] [--timeout s] [--cwd dir] -- <command...>'); process.exit(2); }
const cwd = path.resolve(a.cwd || '.');
const timeoutS = Number(a.timeout || 600);
const label = a.name || slug(words.slice(0, 3).join(' '));
// Logs go to the project's .ultron/, not to a .ultron/ inside the package folder a monorepo command runs in.
const proj = process.env.CLAUDE_PROJECT_DIR && !path.relative(path.resolve(process.env.CLAUDE_PROJECT_DIR), cwd).startsWith('..') ? path.resolve(process.env.CLAUDE_PROJECT_DIR) : cwd;
const logFile = path.join(ultronDir(proj, 'logs'), label + '.log');
const out = fs.openSync(logFile, 'w');

const opts = { cwd, env: quietEnv(), stdio: ['ignore', out, out], detached: !IS_WIN };
const child = words.length === 1 && /\s/.test(words[0]) ? spawnShell(words[0], opts) : spawnCmd(words[0], words.slice(1), opts);
const t0 = Date.now();
let timedOut = false; let spawnErr = null;
const timer = setTimeout(() => { timedOut = true; killTree(child); }, timeoutS * 1000);

child.on('error', (e) => { spawnErr = e; fs.writeSync(out, `\n[q] spawn error: ${e.message}\n`); });
child.on('close', (code, signal) => {
  clearTimeout(timer);
  fs.closeSync(out);
  const log = fs.readFileSync(logFile, 'utf8');
  writeLog(logFile, log); // the log on disk is redacted, like every ultron log
  const where = `log ${relPath(process.cwd(), logFile)}`;
  if (spawnErr) {
    const nf = spawnErr.code === 'ENOENT';
    console.log(`NOT_RUN ${label} ${nf ? `command not found: ${words[0]} (install it, or check the name and PATH)` : `could not start: ${spawnErr.message}`}`);
    process.exit(nf ? 127 : 1);
  }
  if (code === 0 && !timedOut) {
    const warns = (log.match(/^\s*(npm )?warn/gim) || []).length;
    // a passing test run still reports its counts: that line is the evidence
    const fam = detectFamily(words.join(' '), cleanLines(log.slice(-20000)));
    const sum = fam === 'tests' ? (squeeze(log, { cmd: words.join(' '), cwd }).text.split('\n').find((l) => l.startsWith('tests: ')) || '') : '';
    console.log(`OK ${label} ${secs(t0)}${warns ? ` (${warns} warnings)` : ''}${sum ? ' · ' + sum : ''} · ${where}`);
    process.exit(0);
  }
  const why = timedOut ? `TIMEOUT after ${timeoutS}s (long-running server? use smoke.mjs)` : code === null ? `killed by ${signal}` : `exit ${code}`;
  console.log(`FAIL ${label} ${why} ${secs(t0)} · ${where}`);
  for (const l of squeeze(log, { cmd: words.join(' '), cwd }).text.split('\n')) console.log('  ' + l);
  if (NET_HINT.test(log)) console.log('  hint: looks like a network/proxy problem, not a code bug');
  process.exit(code || 1);
});
