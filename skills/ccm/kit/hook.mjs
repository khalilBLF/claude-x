#!/usr/bin/env node
// Claude Code hook entry point for the ultron harness. Reads the hook JSON on stdin.
// Usage (from .claude/settings.json): node "${CLAUDE_PROJECT_DIR}/.claude/ultron/hook.mjs" <session|pre-bash|pre-file|post-bash|post-fail|post-edit|pre-compact|stop>
//        (from the plugin's hooks/hooks.json): node "${CLAUDE_PLUGIN_ROOT}/skills/ccm/kit/hook.mjs" <mode> --plugin
// Plugin mode runs in every project, so it is layered:
//   - a project that installed ultron hooks itself (init.mjs) is left to them: the plugin hook does nothing (no double run)
//   - every project: secret, destructive-command, package, foreground-server and lockfile guards; secret redaction in output;
//     test-weakening warnings after edits; token economy (outline instead of whole large-file reads, squeezed command
//     output with the full log kept outside the project, state-only compaction summaries, a context-size notice to the user)
//   - opted-in projects only (features.json or .claude/ultron/ present): status at session start, output compression with
//     logs in .ultron/, the feature-integrity and quality-gate Stop checks
//   - nothing is written into a project that has not opted in (decision logs go to the plugin data folder)
//
// Failure policy is per risk category (not a global fail-open):
//   session status, output compression, read outlines,
//   compaction instructions, context notices, integrity warnings -> fail-open (work continues, diagnostic logged)
//   secrets, feature integrity                                -> enforced; if the guard itself errors on a risky-looking call: ask
//   destructive operations                                    -> ask (each approval covers one command)
//   package verification                                      -> block (does not exist) / ask (suspicious or unverifiable)
//   stop gate                                                 -> never treats a crash, timeout or empty suite as green
// Every decision is appended (redacted) to .ultron/logs/hooks.jsonl so it can be inspected and tested.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readConfig, readState, writeState, treeFingerprint, ultronDir, stripAnsi, slug, runAsync, KIT_VERSION } from './_lib.mjs';
import { redact, findSecrets } from './_secrets.mjs';
import { classifyBash, classifyFile, featureEditProblems, applyEdits, relTo } from './_guard.mjs';
import { squeeze, detectFamily } from './_squeeze.mjs';
import { outline } from './_outline.mjs';
import { logDir, pruneLogs, sessionState, contextTokens, compactWindow, approxTokens, fmtK } from './_ctx.mjs';

const KIT = path.dirname(fileURLToPath(import.meta.url));
const mode = process.argv[2];
const t0 = Date.now();
let input = {}; let inputError = null;
try { const raw = fs.readFileSync(0, 'utf8'); input = raw.trim() ? JSON.parse(raw) : {}; if (typeof input !== 'object' || !input) throw new Error('not an object'); } catch (e) { inputError = e.message; input = {}; }
const root = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
const PLUGIN = process.argv.includes('--plugin');
const projectHooks = PLUGIN && ['settings.json', 'settings.local.json'].some((f) => { try { return fs.readFileSync(path.join(root, '.claude', f), 'utf8').includes('.claude/ultron/hook.mjs'); } catch { return false; } });
if (projectHooks) process.exit(0);
const OPTED_IN = !PLUGIN || fs.existsSync(path.join(root, 'features.json')) || fs.existsSync(path.join(root, '.claude', 'ultron'));
// Command shown to Claude for a kit tool: the project copy when installed, else this kit's absolute path.
const PROJECT_KIT = fs.existsSync(path.join(root, '.claude', 'ultron', 'feat.mjs'));
const T = (tool) => (PROJECT_KIT ? `node .claude/ultron/${tool}.mjs` : `node "${path.join(KIT, tool + '.mjs')}"`);
const cfg = readConfig(root);
const ti = (input.tool_input && typeof input.tool_input === 'object') ? input.tool_input : {};
const toolName = input.tool_name || '';

function record(decision, rule, reason, extra = {}) {
  try {
    let f;
    if (OPTED_IN) f = path.join(ultronDir(root, 'logs'), 'hooks.jsonl');
    else if (process.env.CLAUDE_PLUGIN_DATA) { fs.mkdirSync(path.join(process.env.CLAUDE_PLUGIN_DATA, 'logs'), { recursive: true }); f = path.join(process.env.CLAUDE_PLUGIN_DATA, 'logs', 'hooks.jsonl'); }
    else return;
    try { if (fs.statSync(f).size > 1_000_000) fs.renameSync(f, f + '.1'); } catch {}
    const target = String(ti.command || ti.file_path || ti.path || '').slice(0, 200);
    fs.appendFileSync(f, JSON.stringify({ t: new Date().toISOString(), sid: input.session_id ? String(input.session_id).slice(0, 12) : undefined, event: mode, tool: toolName || undefined, decision, rule, reason: redact(String(reason || '')).text.slice(0, 300), target: redact(target).text, ms: Date.now() - t0, ...extra }) + '\n');
  } catch {}
}
const exitWith = (obj, decision, rule, reason, extra) => { record(decision, rule, reason, extra); if (obj) process.stdout.write(JSON.stringify(obj)); process.exit(0); };
const pre = (decision, rule, reason, extra = {}, rec) => exitWith({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: decision, permissionDecisionReason: `[ultron] ${reason}`, ...extra } }, decision, rule, reason, rec);
const allow = (rule = null, why = '') => { if (rule) record('allow', rule, why); process.exit(0); };

async function main() {
  if (inputError) { record('error', 'input', inputError); process.stderr.write(`[ultron] hook received invalid input JSON (${inputError}); no check was performed for this call.`); process.exit(1); }
  switch (mode) {
    case 'session': return session();
    case 'pre-bash': return preBash();
    case 'pre-file': return preFile();
    case 'post-bash': return postBash();
    case 'post-fail': return postFail();
    case 'post-edit': return postEdit();
    case 'post-read': return postRead();
    case 'pre-compact': return preCompact();
    case 'stop': return stop();
    default: process.exit(0);
  }
}

// ---------- SessionStart: orientation in ~1 KB instead of re-exploring ----------
async function session() {
  if (input.source && input.source !== 'startup') resetReads(input.source);
  if (!OPTED_IN) process.exit(0);
  const r = await runAsync(process.execPath, [path.join(KIT, 'status.mjs'), root], { cwd: root, timeoutMs: 10_000 });
  let out = (r.out || '').trim();
  if (r.timedOut || r.spawnError) out = `ULTRON status unavailable (${r.timedOut ? 'timeout' : r.spawnError}). Run: ${T('status')}`;
  if (input.source === 'compact') out += '\nContext was just compacted: continue from this status (features.json + PROGRESS.md); do not re-explore the codebase.';
  if (out) process.stdout.write(redact(out).text.slice(0, 3500) + '\n');
  record('allow', 'session', input.source || 'startup');
  process.exit(0);
}

// ---------- PreToolUse Bash / PowerShell ----------
async function preBash() {
  const cmd = String(ti.command ?? '');
  if (!cmd.trim()) return allow();
  const c = classifyBash(cmd, { root, cwd: input.cwd, runInBackground: !!ti.run_in_background, shell: /powershell/i.test(String(input.tool_name || '')) ? 'powershell' : 'posix' });
  if (c.decision === 'deny') return pre('deny', c.rule, c.reason);
  const askReason = c.decision === 'ask' ? c.reason : null;
  // Package verification (slopsquatting): block what does not exist, ask about what is suspicious or unverifiable.
  const pkgPolicy = cfg.pkgGuard === true ? 'ask' : cfg.pkgGuard === false ? 'off' : (cfg.pkgGuard || 'ask');
  if (pkgPolicy !== 'off') {
    const { packagesInCommand, checkCommand } = await import('./pkg.mjs');
    if (packagesInCommand(cmd).length) {
      const res = await checkCommand(cmd, { root });
      const block = res.filter((r) => r.verdict === 'block');
      const ask = res.filter((r) => r.verdict === 'ask' || (r.verdict === 'unknown' && (cfg.pkgUnknown || 'ask') === 'ask'));
      if (block.length && pkgPolicy !== 'warn') return pre('deny', 'packages', 'Package check failed: ' + block.map((r) => r.reason).join('; ') + '. Find the real package name in the official docs before installing.');
      if (ask.length || askReason) return pre('ask', ask.length ? 'packages' : c.rule, [askReason, ask.length && ('Package check: ' + ask.map((r) => r.reason).join('; '))].filter(Boolean).join(' | '));
      const warn = res.filter((r) => r.verdict === 'warn');
      if (warn.length) return exitWith({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: '[ultron] ' + warn.map((r) => r.reason).join('; ') } }, 'allow', 'packages', 'warn');
    }
  }
  if (askReason) return pre('ask', c.rule, askReason);
  return allow();
}

// ---------- PreToolUse Read / Grep / Edit / Write / MultiEdit / NotebookEdit ----------
function preFile() {
  const c = classifyFile(toolName, ti, root);
  if (c.decision !== 'allow') return pre(c.decision, c.rule, c.reason);
  if (toolName === 'Read') { readGuard(); readDedup(); }
  if (toolName === 'Write') writeAdvice();
  const fp = ti.file_path || ti.notebook_path || '';
  if (fp && /(^|[\\/])features\.json$/.test(fp) && ['Edit', 'Write', 'MultiEdit'].includes(toolName)) {
    const abs = path.isAbsolute(fp) ? fp : path.join(root, fp);
    if (!relTo(root, fp).startsWith('..') && fs.existsSync(abs)) {
      const oldTxt = fs.readFileSync(abs, 'utf8');
      const newTxt = toolName === 'Write' ? String(ti.content ?? '') : applyEdits(oldTxt, toolName === 'MultiEdit' ? ti.edits || [] : [ti]);
      const problems = featureEditProblems(oldTxt, newTxt);
      if (problems.length) return pre('deny', 'feature-integrity', `features.json edit ${problems.join(', ')}. Add features or edit failing ones freely; only "${T('feat')} done <id>" marks a feature passing (gate + acceptance steps + evidence). Features are never deleted or renamed; a regression is reported with "feat.mjs reopen <id>".`);
    }
  }
  return allow();
}

// ---------- PreToolUse Read: outline instead of a whole large file (token economy) ----------
// A whole-file Read of a big file stays in context for the rest of the session. Show its outline and let Claude read
// the range it needs. Escape hatch: the same Read sent again (file unchanged) goes through, as does any offset/limit.
const BINARY_EXT = /\.(png|jpe?g|gif|webp|bmp|ico|avif|heic|pdf|ipynb|zip|gz|tgz|tar|7z|rar|woff2?|ttf|otf|eot|mp[34]|wav|ogg|mov|avi|mkv|sqlite3?|db|bin|exe|dll|so|dylib|class|jar|pyc|wasm|node)$/i;
function readGuard() {
  try {
    if (cfg.readOutline === false) return;
    if (['offset', 'limit', 'pages'].some((k) => ti[k] !== undefined && ti[k] !== null) || ti.allow_large) return;
    const fp = String(ti.file_path || ''); if (!fp || BINARY_EXT.test(fp)) return;
    const abs = path.isAbsolute(fp) ? fp : path.join(root, fp);
    const st = fs.statSync(abs);
    const minBytes = Number(cfg.readOutlineBytes || 40_000); const minLines = Number(cfg.readOutlineLines || 700);
    if (!st.isFile() || st.size < Math.min(minBytes, 16_000) || st.size > 16 * 1024 * 1024) return;
    const text = fs.readFileSync(abs, 'utf8');
    if (text.slice(0, 8000).includes('\u0000')) return;
    const nLines = text.split('\n').length;
    if (st.size < minBytes && nLines < minLines) return;
    const ss = sessionState(root, input.session_id, OPTED_IN);
    const key = `${abs}|${st.size}|${Math.round(st.mtimeMs)}`;
    const seen = ss.get().outlined || [];
    if (seen.includes(key)) return record('allow', 'read-outline', 'repeat: whole read allowed');
    ss.set({ outlined: [...seen.slice(-60), key] });
    const o = outline(abs, text);
    const shown = relTo(root, abs).startsWith('..') ? abs : relTo(root, abs);
    const whole = approxTokens(text.length + nLines * 7);
    const reason = `${shown} is large (${nLines} lines, ~${fmtK(whole)} tokens if read whole, and it would stay in context for the rest of the session). Read only the part you need: Read with offset and limit around the line below (about 80-150 lines), or Grep for the name. If you really need all of it, send the same Read again.\n${o.text}`;
    pre('deny', 'read-outline', reason, {}, { before: text.length, after: reason.length });
  } catch (e) { record('error', 'read-outline', e.message); }
}

// ---------- PreToolUse Read: no second copy of an unchanged file (token economy) ----------
// Every Read result stays in context, so reading the same unchanged range again only adds a duplicate. A repeat of a range
// already read in this context (same content hash, within the last DEDUP_WINDOW file calls, no compaction since) is answered
// with a one-line note instead. Escape hatch: the same Read sent again goes through (a subagent, or trimmed context).
const DEDUP_WINDOW = 30;
function readSpan(t) {
  const off = Number(t.offset) > 0 ? Number(t.offset) : 1;
  const lim = Number(t.limit) > 0 ? Number(t.limit) : 2000;
  return [off, off + lim - 1];
}
function readDedup() {
  try {
    if (cfg.readDedup === false || ti.pages) return;
    const fp = String(ti.file_path || ''); if (!fp || BINARY_EXT.test(fp)) return;
    const abs = path.isAbsolute(fp) ? fp : path.join(root, fp);
    const st = fs.statSync(abs); if (!st.isFile() || st.size > 4 * 1024 * 1024) return;
    const buf = fs.readFileSync(abs);
    const h = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 16);
    const scope = String(input.agent_id || 'main');
    const ss = sessionState(root, input.session_id, OPTED_IN); const s = ss.get();
    const calls = (s.fileCalls || 0) + 1;
    const reads = (s.reads && s.reads.scope === scope) ? s.reads.items : [];
    const [a, b] = readSpan(ti);
    const hit = reads.find((r) => r.f === abs && r.h === h && r.a <= a && r.b >= b && calls - r.n <= DEDUP_WINDOW);
    const key = `${abs}|${a}|${b}|${h}`;
    if (hit && s.dedupDenied !== key) {
      ss.set({ fileCalls: calls, dedupDenied: key });
      const shown = relTo(root, abs).startsWith('..') ? abs : relTo(root, abs);
      const lines = buf.toString('utf8').split('\n').length;
      const reason = `${shown} (lines ${a}-${Math.min(b, lines)}) is unchanged since you read it ${calls - hit.n} file call${calls - hit.n === 1 ? '' : 's'} ago, so that text is still above in your context: use it instead of a second copy. If you cannot see it (you are a subagent, or the context was trimmed), send the same Read again and it will go through.`;
      const covered = Math.min(b, lines) - a + 1;
      return pre('deny', 'read-dedup', reason, {}, { before: Math.round(buf.length * Math.min(1, covered / Math.max(1, lines))), after: reason.length });
    }
    ss.set({ fileCalls: calls, dedupDenied: hit ? null : s.dedupDenied });
    if (hit) record('allow', 'read-dedup', 'repeat after note: read allowed');
  } catch (e) { record('error', 'read-dedup', e.message); }
}
// PostToolUse Read: remember what this context now holds (only reads that succeeded).
function postRead() {
  try {
    if (cfg.readDedup === false || ti.pages) return allow();
    const fp = String(ti.file_path || ''); if (!fp || BINARY_EXT.test(fp)) return allow();
    const abs = path.isAbsolute(fp) ? fp : path.join(root, fp);
    const st = fs.statSync(abs); if (!st.isFile() || st.size > 4 * 1024 * 1024) return allow();
    const h = crypto.createHash('sha1').update(fs.readFileSync(abs)).digest('hex').slice(0, 16);
    const scope = String(input.agent_id || 'main');
    const ss = sessionState(root, input.session_id, OPTED_IN); const s = ss.get();
    const reads = (s.reads && s.reads.scope === scope) ? s.reads.items : [];
    const [a, b] = readSpan(ti);
    const items = [...reads.filter((r) => !(r.f === abs && r.a === a && r.b === b)), { f: abs, h, a, b, n: s.fileCalls || 0 }].slice(-80);
    ss.set({ reads: { scope, items } });
  } catch (e) { record('error', 'post-read', e.message); }
  process.exit(0);
}
function resetReads(why) { try { sessionState(root, input.session_id, OPTED_IN).set({ reads: null, dedupDenied: null }); record('allow', 'read-dedup-reset', why); } catch {} }

// ---------- PreToolUse Write over an existing file: Edit costs far fewer output tokens ----------
function writeAdvice() {
  try {
    if (cfg.writeAdvice === false) return;
    const fp = String(ti.file_path || ''); const abs = path.isAbsolute(fp) ? fp : path.join(root, fp);
    if (!fp || !fs.existsSync(abs)) return;
    const oldLines = fs.readFileSync(abs, 'utf8').split('\n'); if (oldLines.length < 150) return;
    const newLines = String(ti.content ?? '').split('\n');
    const pool = new Map(); for (const l of oldLines) pool.set(l, (pool.get(l) || 0) + 1);
    let same = 0; for (const l of newLines) { const c = pool.get(l); if (c) { same++; pool.set(l, c - 1); } }
    const ratio = same / Math.max(1, newLines.length);
    if (ratio < 0.7) return;
    const ss = sessionState(root, input.session_id, OPTED_IN); const seen = ss.get().writeAdvised || [];
    if (seen.includes(abs)) return;
    ss.set({ writeAdvised: [...seen.slice(-40), abs] });
    const msg = `[ultron] This Write re-sends all ${newLines.length} lines of ${relTo(root, abs)} although ${Math.round(ratio * 100)}% of them are unchanged. For the next change to an existing file, use Edit or MultiEdit with only the changed lines: output tokens are the slowest and most expensive part of a turn.`;
    exitWith({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: msg } }, 'allow', 'write-advice', `${newLines.length} lines, ${Math.round(ratio * 100)}% unchanged`);
  } catch (e) { record('error', 'write-advice', e.message); }
}

// ---------- PostToolUse Edit/Write: syntax check of the file just changed (cloud sessions have no language server) ----------
function syntaxProblem(abs, rel) {
  if (cfg.syntaxCheck === false || !fs.existsSync(abs)) return null;
  const st = fs.statSync(abs); if (!st.isFile() || st.size > 2 * 1024 * 1024) return null;
  const ext = path.extname(abs).toLowerCase();
  const first = (s) => String(s || '').split('\n').map((l) => l.trim()).filter(Boolean);
  try {
    if (ext === '.json' && !/(^|\/)(tsconfig[^/]*|jsconfig|\.?devcontainer|settings|launch|tasks|extensions|deno|biome)\.json$|\.vscode\//.test(rel)) {
      const txt = fs.readFileSync(abs, 'utf8').replace(/^\uFEFF/, '');
      try { JSON.parse(txt); return null; } catch (e) {
        // A file written with comments is read by a JSONC tool (.eslintrc.json, turbo.json, api-extractor.json): only a
        // real syntax error counts there. package.json and composer.json are always strict.
        const noComments = txt.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m, s) => s || '');
        if (noComments !== txt && !/(^|\/)(package|composer)\.json$/.test(rel)) { try { JSON.parse(noComments.replace(/("(?:\\.|[^"\\])*")|,(\s*[}\]])/g, (m, s, c) => s || c)); return null; } catch {} }
        return `invalid JSON: ${e.message}`;
      }
    }
    const run = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8', timeout: 4000, windowsHide: true, cwd: root, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
    if (['.js', '.mjs', '.cjs'].includes(ext)) {
      const r = run(process.execPath, ['--check', abs]); if (r.error || r.status === 0) return null;
      const l = first(r.stderr); const at = (l[0] || '').match(/:(\d+)$/); const msg = l.find((x) => /Error/.test(x)) || l[0] || 'syntax error';
      // JSX, Flow and decorators are valid for the project's compiler (Babel, esbuild, SWC) but not for plain Node.
      if (/Unexpected token '<'/.test(msg) || /^@/.test(l[1] || '') || /@flow\b/.test(fs.readFileSync(abs, 'utf8').slice(0, 2000))) return null;
      return `${msg.slice(0, 200)}${at ? ` (line ${at[1]})` : ''}`;
    }
    if (ext === '.py') {
      const py = process.platform === 'win32' ? 'python' : 'python3';
      // Bytes, so a PEP 263 coding line (latin-1 files) is honoured; only a SyntaxError is reported.
      const r = run(py, ['-c', 'import ast,sys\nsrc=open(sys.argv[1],"rb").read()\ntry:\n ast.parse(src,sys.argv[1])\nexcept SyntaxError as e:\n print(f"line {e.lineno}: {e.msg}"); sys.exit(1)\nexcept Exception:\n pass', abs]);
      const line = first(r.stdout)[0] || '';
      if (r.error || r.status === 0 || !/^line /.test(line)) return null; return `SyntaxError ${line}`.slice(0, 220);
    }
    if (['.sh', '.bash'].includes(ext) && process.platform !== 'win32') {
      const r = run('bash', ['-n', abs]); if (r.error || r.status === 0) return null; return first(r.stderr)[0]?.replace(abs, rel).slice(0, 220) || 'bash syntax error';
    }
  } catch { return null; }
  return null;
}

// ---------- PostToolUse Bash: redact secrets always; squeeze big output, full (redacted) log on disk ----------
const NOISY = /\b(npm|pnpm|yarn|bun|npx|bunx|pip3?|uv|poetry|pipenv|cargo|go|mvn|gradlew?|dotnet|docker|composer|bundle|make|cmake|tsc|vue-tsc|eslint|biome|jest|vitest|mocha|pytest|ruff|mypy|pyright|flake8|pylint|next|vite|webpack|expo|prisma|playwright|alembic|rspec|phpunit|swift|flutter|dart|deno|turbo|nx)\b/;
const EXACT = /^\s*(cat|head|tail|sed|awk|grep|rg|git\s+(diff|show|log|blame)|ls|find|tree|jq|yq|diff|wc|echo|printf|type|Get-Content|nl|less|more|od|xxd)\b/;
const isKitCmd = (cmd) => /\.claude[\\/]ultron[\\/]|(?:^|[\\/"' ])(?:ultron-max|ccm|cx)[\\/](kit|scripts)[\\/]/.test(cmd) || cmd.includes(KIT) || cmd.includes(path.join(KIT, '..', 'scripts'));
function postBash() {
  const resp = input.tool_response;
  if (!resp || typeof resp !== 'object' || typeof resp.stdout !== 'string' || resp.isImage) return allow();
  const cmd = String(ti.command || '');
  const text = resp.stdout + (resp.stderr ? '\n' + resp.stderr : '');
  const rd = redact(text);
  // Claude Code already moved an oversized result to a file and shows a preview with its path: leave that untouched.
  const persisted = /tool-results[\\/]|persisted-output|Output too large|output (was )?saved to/i.test(text);
  const limit = cfg.compressBash === false || isKitCmd(cmd) || persisted ? Infinity : EXACT.test(cmd) ? 16_000 : NOISY.test(cmd) ? 1_200 : 6_000;
  if (text.length <= limit && !rd.count) return allow();
  let body = rd.text; let head = ''; let rule = 'redact';
  if (rd.text.length > limit) {
    let sq = null;
    if (EXACT.test(cmd)) {
      const t = stripAnsi(rd.text); const ls = t.split('\n');
      // Few but very long lines (minified JS, one-line JSON): cut by characters, never repeat lines.
      sq = ls.length > 180 ? [...ls.slice(0, 150), `… ${ls.length - 180} lines omitted …`, ...ls.slice(-30)].join('\n') : t;
      if (sq.length > 16_000) sq = `${t.slice(0, 12_000)}\n… ${t.length - 14_000} characters omitted …\n${t.slice(-2_000)}`;
    }
    else sq = squeeze(rd.text, { cmd, cwd: root, budget: 2600 }).text;
    if (sq.length < rd.text.length * 0.8) {
      const dir = logDir(root, OPTED_IN);
      const file = path.join(dir, `bash-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}-${slug(cmd.split(/\s+/).slice(0, 3).join(' '))}.log`);
      fs.writeFileSync(file, stripAnsi(rd.text));
      pruneLogs(dir);
      const shown = OPTED_IN ? path.relative(root, file).replace(/\\/g, '/') : file;
      body = sq; rule = 'compress';
      head = `[ultron] output ${text.length} chars -> ${sq.length}; full log (secrets redacted): ${shown} (Grep it for details; do not cat it)\n`;
    }
  }
  if (rd.count) head += `[ultron] ${rd.count} secret(s) redacted from this output (${rd.types.join(', ')}). Do not print secrets; refer to them by variable name.\n`;
  if (rule === 'redact' && !rd.count) return allow();
  const outText = head + body;
  exitWith({ hookSpecificOutput: { hookEventName: 'PostToolUse', updatedToolOutput: { stdout: outText, stderr: '', interrupted: !!resp.interrupted, isImage: false } } }, 'rewrite', rd.count && rule === 'redact' ? 'redact' : 'compress', `${text.length}->${outText.length}`, { before: text.length, after: outText.length });
}

// ---------- PostToolUseFailure Bash: a failed command's output cannot be rewritten; point once to q.mjs ----------
function postFail() {
  try {
    if (input.is_interrupt || !/^(Bash|PowerShell)$/.test(toolName) || cfg.compressBash === false) return allow();
    const cmd = String(ti.command || ''); const err = String(input.error || '');
    // Loop detector: the same command failing the same way a third time means guessing, not debugging.
    if (cfg.loopGuard !== false && cmd.trim()) {
      const firstErr = stripAnsi(err).split('\n').map((l) => l.trim()).find((l) => /error|fail|exception|cannot|not found|undefined|denied|panic|traceback/i.test(l)) || stripAnsi(err).split('\n').find((l) => l.trim()) || '';
      const key = crypto.createHash('sha1').update(slug(cmd.replace(/\s+/g, ' ').trim().slice(0, 160)) + '|' + firstErr.replace(/\d+/g, '#').replace(/0x[0-9a-f]+/gi, '#').slice(0, 160)).digest('hex').slice(0, 16); // hashed: no command or error text (secrets) in session state
      const lss = sessionState(root, input.session_id, OPTED_IN); const ls = lss.get();
      const loops = ls.failLoops || {}; const n = (loops[key] || 0) + 1;
      const keys = Object.keys(loops); if (keys.length > 80) for (const k of keys.slice(0, keys.length - 80)) delete loops[k];
      lss.set({ failLoops: { ...loops, [key]: n } });
      if (n === 3 || n === 6) return exitWith({ hookSpecificOutput: { hookEventName: 'PostToolUseFailure', additionalContext: `[ultron] This command has now failed ${n} times with the same error ("${redact(firstErr).text.slice(0, 140)}"). Stop retrying variations. Follow fix.md: reproduce once, read the full error and the code it points to, list 2-3 hypotheses with one cheap test each, and change one thing at a time. If it depends on something you cannot see (env, network, credentials), report it to the user as blocked.` } }, 'warn', 'fail-loop', `n=${n}`);
    }
    if (isKitCmd(cmd) || /\bq\.mjs\b/.test(cmd) || err.length < 2_500) return allow();
    const fam = detectFamily(cmd, err.split('\n'));
    if (fam === 'generic' && !NOISY.test(cmd)) return allow();
    const ss = sessionState(root, input.session_id, OPTED_IN); const s = ss.get();
    const told = s.failNudged || [];
    const missed = (s.failMissed || 0) + err.length;
    if (told.includes(fam)) { ss.set({ failMissed: missed }); return record('allow', 'fail-output', 'already told', { missed: err.length }); }
    ss.set({ failNudged: [...told, fam], failMissed: missed });
    const sq = squeeze(err, { cmd, cwd: root });
    exitWith({ hookSpecificOutput: { hookEventName: 'PostToolUseFailure', additionalContext: `[ultron] This failed ${fam === 'generic' ? 'command' : fam} output (~${fmtK(approxTokens(err.length))} tokens) now stays in context for the rest of the session; the same facts fit in ~${fmtK(approxTokens(sq.after))} tokens. Run test, typecheck, lint, build and install commands as: ${T('q')} <command>  (grouped failures with file:line, full log on disk).` } }, 'warn', 'fail-output', fam, { missed: err.length });
  } catch (e) { record('error', 'fail-output', e.message); return allow(); }
}

// ---------- PreCompact: a short, state-only summary (every later request re-sends it) ----------
function preCompact() {
  resetReads('compact');
  const lines = [
    'Compaction summary rules (ultron token economy): keep it short and state-only, because every later request re-sends this summary.',
    'Keep, one line each: the user\'s goal, constraints, language and stated preferences; decisions with a one-line reason; what is done and which check proved it; what is in progress, failing or blocked (check, error, file:line); files changed (paths only); the exact next step.',
    'Leave out: file contents, code, diffs, command and tool output, logs, stack traces, search results, dead ends and resolved errors. Do not copy what the repository already records (features.json, PROGRESS.md, DECISIONS.md, HANDOFF.md, git history): name the file instead.',
  ];
  if (OPTED_IN) lines.push(`After compaction the ultron status is printed automatically; continue from it (${T('feat')} next) instead of re-reading the codebase.`);
  process.stdout.write(lines.join('\n') + '\n');
  record('allow', 'pre-compact', String(input.trigger || ''));
  process.exit(0);
}

// ---------- Context notice for the user (Stop): a long context makes every message expensive ----------
function contextNotice() {
  try {
    if (cfg.contextNotice === false) return null;
    const c = contextTokens(input.transcript_path); if (!c) return null;
    const first = Number(cfg.contextNoticeAt || 120_000); const step = Number(cfg.contextNoticeStep || 60_000);
    if (c.tokens < first) return null;
    const band = Math.floor((c.tokens - first) / step);
    const ss = sessionState(root, input.session_id, OPTED_IN); const s = ss.get();
    if (typeof s.noticeBand === 'number' && s.noticeBand >= band) return null;
    ss.set({ noticeBand: band });
    const win = compactWindow(root);
    const ar = /[؀-ۿ]/.test(String(input.last_assistant_message || ''));
    const k = fmtK(c.tokens);
    record('warn', 'context-notice', `${c.tokens} tokens`, { context: c.tokens });
    if (ar) return OPTED_IN
      ? `[ultron] السياق الآن ~${k} توكن، وكل رسالة تعيد إرساله كله${win ? ` (الضغط التلقائي عند ${fmtK(win)})` : ''}. حالة العمل محفوظة في المشروع: عند نهاية المهمة الحالية اكتب /clear ثم «كمّل» لتبدأ بسياق صغير.`
      : `[ultron] السياق الآن ~${k} توكن، وكل رسالة تعيد إرساله كله. عند نهاية المهمة: اكتب /compact، أو اطلب ملاحظة تسليم قصيرة ثم /clear.`;
    return OPTED_IN
      ? `[ultron] Context is ~${k} tokens and every message re-sends all of it${win ? ` (auto-compact at ${fmtK(win)})` : ''}. Work state is saved in the repo: when this task is done, type /clear and then "continue" to start small.`
      : `[ultron] Context is ~${k} tokens and every message re-sends all of it. When this task is done: /compact, or ask for a short handoff note and then /clear.`;
  } catch (e) { record('error', 'context-notice', e.message); return null; }
}

// ---------- PostToolUse Edit/Write/MultiEdit: integrity warnings (tool already ran) ----------
async function postEdit() {
  const fp = ti.file_path || ''; const r = relTo(root, String(fp));
  const added = ti.content ?? (Array.isArray(ti.edits) ? ti.edits.map((e) => e.new_string || '').join('\n') : ti.new_string || '');
  const removed = Array.isArray(ti.edits) ? ti.edits.map((e) => e.old_string || '').join('\n') : ti.old_string || '';
  const isTest = /(\.|\/)(test|spec)s?\.[a-z]+$|(^|\/)(__tests__|tests?|e2e)\/|(^|\/)test_[^/]+\.py$|_test\.(py|go)$/.test(r);
  const count = (s, re) => (String(s).match(re) || []).length;
  const issues = [];
  // Prose (docs, READMEs, skill files) quotes these patterns as examples: integrity checks apply to code only, per language,
  // and to code outside strings and comments (a file that names "eslint-disable" in a string or says "as any other" in a
  // comment silences nothing). A silencer is matched only in its comment form (// @ts-ignore, # noqa).
  const prose = /\.(md|mdx|markdown|txt|rst|adoc|org)$/i.test(r) || /(^|\/)probes\.json$/.test(r);
  const JS = /\.(m?[jt]sx?|c[jt]s|vue|svelte|astro)$/i.test(r), TS = /\.(m?tsx?|cts|vue|svelte|astro)$/i.test(r), PY = /\.pyi?$/i.test(r);
  const code = (s) => String(s).replace(JS ? /\/\/[^\n]*|\/\*[\s\S]*?\*\/|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g
    : PY ? /#[^\n]*|"""[\s\S]*?"""|'''[\s\S]*?'''|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"/g : /$^/g, (m) => m.replace(/[^\n]/g, ' '));
  const addedCode = code(added), removedCode = code(removed);
  const freshIn = (a, b, re) => count(a, re) > count(b, re);
  if (isTest && !prose) {
    if (freshIn(addedCode, removedCode, /\b(it|test|describe)\.(only|skip)\(|\bx(it|describe|test)\(|\btest\.fixme\(|@pytest\.mark\.skip|\.todo\(/g)) issues.push('a test was skipped/focused (.skip/.only/xit/todo/pytest skip)');
    if (freshIn(addedCode, removedCode, /expect\(\s*(true|1|!0)\s*\)\.toBe\(\s*(true|1)\s*\)|assert\s+True\b|expect\(\s*true\s*\)/g)) issues.push('an always-true assertion was added');
    const ea = count(removedCode, /\bexpect\(|\bassert\b/g), eb = count(addedCode, /\bexpect\(|\bassert\b/g);
    if (ea > 0 && eb < ea) issues.push(`assertions went from ${ea} to ${eb} in this edit`);
  }
  const silencer = JS ? /(\/\/|\/\*|<!--)\s*(@ts-ignore|@ts-nocheck|eslint-disable)\b/g : PY ? /#\s*(type:\s*ignore|noqa)\b/g : null;
  // `as any` / `: any` in TypeScript code; "as any other ..." (a following word other than `as`) is prose.
  const anyCast = /\bas\s+any\b(?!\s+(?!as\b)[A-Za-z_$])|:\s*any\b(?![\w$(])/g;
  if (!prose && ((silencer && freshIn(added, removed, silencer)) || (TS && freshIn(addedCode, removedCode, anyCast)))) issues.push('a type/lint check was silenced (@ts-ignore, eslint-disable, as any, type: ignore, noqa)');
  // Example credentials (postgres://user:pass@localhost, fixture passwords in tests and docs) are not leaks.
  const localUrl = (s, h) => s.type === 'url-credentials' && /@(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|host\.docker\.internal|[\w-]+(:\d+)?(\/|$)|[\w.-]*example\.(com|org|net))/i.test(added.slice(h.index, h.index + h.length));
  if (!/(^|\/)\.env/.test(r) && findSecrets(added).some((s) => s.type !== 'env-secret' && !((isTest || prose) && s.type === 'inline-secret') && !localUrl(s, s))) issues.push('a secret-looking value was written into a source file (use env vars)');
  // Dangerous sinks and silent failures in the lines just added: advisory, once per file and rule per session.
  let sinks = [];
  try {
    if (cfg.editWarnings !== false) {
      const { sinkWarnings } = await import('./_sinks.mjs');
      const fresh2 = sinkWarnings(r, added).filter((w) => !sinkWarnings(r, removed).some((x) => x.id === w.id));
      if (fresh2.length) {
        const ss = sessionState(root, input.session_id, OPTED_IN); const seen = ss.get().sinkSeen || [];
        sinks = fresh2.filter((w) => !seen.includes(`${r}|${w.id}`));
        if (sinks.length) ss.set({ sinkSeen: [...seen.slice(-200), ...sinks.map((w) => `${r}|${w.id}`)] });
      }
    }
  } catch (e) { record('error', 'edit-sinks', e.message); }
  let syntax = null;
  try { syntax = syntaxProblem(path.isAbsolute(String(fp)) ? String(fp) : path.join(root, String(fp)), r); } catch (e) { record('error', 'syntax', e.message); }
  if (syntax) sinks = [{ id: 'syntax', msg: `the file no longer parses: ${syntax}. Fix it before running anything else` }, ...sinks];
  const sinkText = sinks.map((w) => `${w.id}: ${w.msg}`).join('; ');
  if (!issues.length) {
    if (!sinks.length) return allow();
    return exitWith({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: `[ultron] ${r}: ${sinkText}.${sinks.some((w) => w.id !== 'syntax') ? ' If a warning is intended and safe, add "ultron-ignore <rule>: reason" next to it.' : ''}` } }, 'warn', 'edit-sinks', sinks.map((w) => w.id).join(','));
  }
  record('warn', 'integrity', issues.join('; '));
  process.stderr.write(`[ultron integrity] ${r}: ${issues.join('; ')}. Do not weaken tests or silence checks to get green: fix the cause. If it is truly intended, say why in DECISIONS.md.${sinkText ? ` Also: ${sinkText}.` : ''}`);
  process.exit(2);
}

// ---------- Stop: no "done" on red, on a crash, on a timeout, or with unverified features ----------
const CLAIM = /\b(done|fixed|works|working now|all (the )?(tests|checks) (pass|passed|are passing|green)|tests? (pass|passed|passes|passing)|complete[ds]?|finished|ready|implemented|shipped|resolved|verified|green)\b|(^|[\s،.:!])(تم|تمت|انتهيت|أنهيت|جاهز|جاهزة|يعمل|تعمل|نجح|نجحت|أصلحت|اكتمل|اكتملت|أنجزت|حللت|كل الاختبارات|الاختبارات (تمر|ناجحة|نجحت))([\s،.:!؟?]|$)/i;
async function stop() {
  let notice;
  const say = () => (notice === undefined ? (notice = contextNotice()) : notice);
  const done = (rule, why) => { const n = say(); if (rule) record('allow', rule, why); if (n) process.stdout.write(JSON.stringify({ systemMessage: n })); process.exit(0); };
  const warnMsg = (m) => [m, say()].filter(Boolean).join('\n');
  if (cfg.stopGate === 'off' || !OPTED_IN) return done();
  const st = readState(root);
  const msg = String(input.last_assistant_message || '').trim();
  const block = (reason, rule) => {
    const fp = treeFingerprint(root) || 'nofp';
    const n = (st.stopBlocks && st.stopBlocks.fp === fp ? st.stopBlocks.n : 0) + 1;
    writeState(root, { stopBlocks: { fp, n } });
    if (n > 2) return exitWith({ systemMessage: warnMsg(`[ultron] ${reason.split('\n')[0]} (not blocking again for the same code)`) }, 'warn', rule, 'repeat');
    exitWith({ decision: 'block', reason: `[ultron] ${reason}` }, 'block', rule, reason.split('\n')[0]);
  };
  if (input.stop_hook_active) {
    if (st.lastGate && st.lastGate.verdict && st.lastGate.verdict.state !== 'PASS' && st.lastGate.fp !== treeFingerprint(root)) return exitWith({ systemMessage: warnMsg(`[ultron] Finished while the last gate was ${st.lastGate.verdict.state}${st.lastGate.verdict.reason ? '(' + st.lastGate.verdict.reason + ')' : ''}. Treat the work as not verified.`) }, 'warn', 'stop', 'finished not green');
    return done();
  }
  // A real question to the user ends the turn without a gate run, but a completion claim followed by a question
  // ("Done, all tests pass. Deploy now?") is still a claim and is verified like any other finish.
  if (/[?؟]\s*$/.test(msg) && !CLAIM.test(msg)) return done('stop', 'question to the user');
  // Feature integrity: any passing feature without matching evidence, whatever edited the file.
  try {
    const { loadFeatures, featureStatus, ledgerFile } = await import('./_features.mjs');
    const L = loadFeatures(root);
    if (L.ok && fs.existsSync(ledgerFile(root))) {
      const bad = [...featureStatus(root, L.list)].filter(([, s]) => s.status === 'unverified');
      if (bad.length) return block(`features.json marks ${bad.map(([id]) => id).join(', ')} as passing without matching evidence (${bad[0][1].why}). Run "${T('feat')} verify ${bad[0][0]}" or set it back to "passes": false, and tell the user.`, 'feature-integrity');
    }
  } catch (e) { record('error', 'feature-integrity', e.message); }
  if (!fs.existsSync(path.join(root, '.git'))) return done('stop', 'no git: cannot tell what changed');
  const fp = treeFingerprint(root);
  if (!fp) return done('stop', 'no fingerprint');
  if (st.lastGate && st.lastGate.ok && st.lastGate.fp === fp) return done();
  // Paths with spaces or non-ASCII names come quoted unless core.quotePath is off; a rename is "old -> new".
  const changed = String(spawnSync('git', ['-c', 'core.quotePath=false', 'status', '--porcelain'], { cwd: root, encoding: 'utf8' }).stdout || '').split('\n').filter(Boolean).map((l) => l.slice(3).split(' -> ').pop().replace(/^"|"$/g, ''));
  const code = changed.filter((f) => /\.(m?[jt]sx?|cjs|cts|py|vue|svelte|astro|css|scss|prisma|sql|json|toml|ya?ml|go|rs|java|kts?|scala|gradle|cs|fs|csproj|fsproj|sln|php|xml|rb|swift|dart|c|cc|cpp|cxx|h|hpp|ex|exs)$/.test(f) && !/^\.ultron\//.test(f) && !/(^|\/)(package-lock|features)\.json$/.test(f));
  if (!code.length && (!st.lastGate || st.lastGate.ok)) return done();
  const gateFile = path.join(KIT, 'gate.mjs');
  if (!fs.existsSync(gateFile)) return block(`The quality gate could not run (${gateFile} is missing). Do not claim the work is verified; tell the user verification did not run.`, 'stop-gate');
  const timeoutMs = Number(cfg.stopTimeoutSec || 150) * 1000;
  const g = await runAsync(process.execPath, [gateFile, root, '--fast', '--json', '--timeout', String(Math.max(30, Math.round(timeoutMs / 1000) - 5))], { cwd: root, timeoutMs });
  if (g.spawnError) return block(`The quality gate could not start (${g.spawnError}). Verification did NOT run: say so to the user instead of claiming success.`, 'stop-gate');
  if (g.timedOut) return block(`The quality gate did not finish within ${Math.round(timeoutMs / 1000)}s (inconclusive, process killed). The work is NOT verified: run "${T('gate')} --fast" yourself or tell the user verification is pending.`, 'stop-gate');
  let res = null; // the last JSON line with a verdict (a warning printed after it must not hide the result)
  for (const l of String(g.out || '').trim().split('\n').reverse()) { if (!l.startsWith('{')) continue; try { const j = JSON.parse(l); if (j && j.verdict) { res = j; break; } } catch {} }
  if (!res || !res.verdict) return block(`The quality gate produced no readable result (exit ${g.code}). Treat the work as NOT verified and tell the user.`, 'stop-gate');
  const v = res.verdict;
  if (v.state === 'PASS') return done('stop', 'gate PASS');
  if (v.state === 'NOT_RUN' && ['not_applicable', 'skipped'].includes(v.reason)) return done('stop', `gate NOT_RUN(${v.reason})`);
  const lines = res.steps.filter((s) => s.state !== 'PASS').map((s) => `${s.state} ${s.name}${s.reason ? ` (${s.reason}${s.detail ? ': ' + s.detail : ''})` : ''}${s.cause ? ' [' + s.cause + ']' : ''}${s.log ? ' · log ' + s.log : ''}`);
  if (v.state === 'FAIL') return block(`The quality gate is red after your changes. Fix it before finishing, or tell the user exactly what is still broken:\n${lines.join('\n')}`, 'stop-gate');
  return block(`The quality gate could not verify your changes (NOT_RUN: ${v.detail || v.reason}). Do not say the work is tested or done; fix what prevents verification or report it to the user as unverified:\n${lines.join('\n')}`, 'stop-gate');
}

// Risk-aware internal error handling: never crash silently.
main().catch((e) => {
  const msg = String(e && e.message || e).slice(0, 200);
  record('error', 'internal', msg);
  if (mode === 'pre-bash' || mode === 'pre-file') {
    const raw = String(ti.command || ti.file_path || '');
    if (/rm\s+-\w*r|--force|reset\s+--hard|DROP\s|TRUNCATE|\.env\b|id_rsa|\.pem\b|features\.json|evidence\.json|ledger\.key|publish|deploy|destroy|delete/i.test(raw))
      return pre('ask', 'internal', `ultron guard error (${msg}); this call looks risky, so confirm it manually.`);
    process.exit(0);
  }
  if (mode === 'stop') { process.stdout.write(JSON.stringify({ systemMessage: `[ultron] Stop check failed internally (${msg}); the work was not verified by ultron.` })); process.exit(0); }
  process.exit(0);
});
