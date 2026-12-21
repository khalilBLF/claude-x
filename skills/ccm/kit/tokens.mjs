#!/usr/bin/env node
// Where did the tokens go? Reads Claude Code session transcripts (~/.claude/projects/<project>/*.jsonl) and reports
// per-session usage (fresh input, cache reads and writes, output), tool calls, the tool results that weighed most,
// and sessions with versus without Claude Code Max, so savings are measured instead of assumed. Read-only.
// Usage: node tokens.mjs [dir] [--last 10] [--session <id>] [--all-projects] [--transcripts <folder>] [--json]
//        node tokens.mjs [dir] --audit [--session <id>] [--json]   where context was wasted (re-reads, rewrites, reruns, cache misses)
//        node tokens.mjs [dir] --savings [--session <id>|--all] [--json]   what the ultron hooks kept out of context
// Numbers come from the usage fields Claude Code records; tool-result weight is in characters (about 3.5 per token).
// Transcripts can contain anything the session saw: this tool prints sizes and names only, never content.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs, findRoot } from './_lib.mjs';

const a = parseArgs(process.argv.slice(2), ['json', 'all-projects', 'savings', 'all', 'audit']);
const root = path.resolve(a._[0] || findRoot());
if (a.savings) savings();
const base = a.transcripts ? path.resolve(a.transcripts) : path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
const say = (s) => { if (!a.json) console.log(s); };
const slug = (p) => p.replace(/[^A-Za-z0-9]/g, '-');
const dirs = (() => {
  if (!fs.existsSync(base)) return [];
  if (a.transcripts && fs.readdirSync(base).some((f) => f.endsWith('.jsonl'))) return [base];
  const all = fs.readdirSync(base).map((d) => path.join(base, d)).filter((d) => fs.statSync(d).isDirectory());
  return a['all-projects'] ? all : all.filter((d) => path.basename(d) === slug(root));
})();
if (!dirs.length) { const msg = `no transcripts for ${root} under ${base}${a['all-projects'] ? '' : ' (try --all-projects or --transcripts <folder>)'}`; if (a.json) console.log(JSON.stringify({ sessions: [], note: msg })); else say(`tokens: NOT_RUN(empty) · ${msg}`); process.exit(2); }

const KIT_RE = /(\.claude\/ultron|(?:ultron-max|ccm|cx)\/kit|(?:ultron-max|ccm|cx)\/scripts)\/(\w[\w-]*)\.mjs/;
function analyze(file) {
  const s = { id: path.basename(file, '.jsonl'), project: path.basename(path.dirname(file)), start: null, end: null, turns: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, tools: {}, results: {}, biggest: [], ultron: false, modes: new Set(), kit: {} };
  const byMsg = new Map(); const toolName = new Map();
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue; let e; try { e = JSON.parse(line); } catch { continue; }
    if (e.timestamp) { const t = Date.parse(e.timestamp); if (!s.start || t < s.start) s.start = t; if (!s.end || t > s.end) s.end = t; }
    const m = e.message;
    if (e.type === 'user' && m && typeof m.content === 'string') s.turns++;
    if (e.type === 'assistant' && m) {
      if (m.usage) byMsg.set(m.id || e.uuid, m.usage);
      for (const b of Array.isArray(m.content) ? m.content : []) if (b.type === 'tool_use') {
        toolName.set(b.id, b.name); s.tools[b.name] = (s.tools[b.name] || 0) + 1;
        const inp = JSON.stringify(b.input || {});
        if (b.name === 'Skill' && /ultron-max|"(?:[\w-]+:)?(?:ccm|cx)"/.test(inp)) s.ultron = true;
        const km = inp.match(KIT_RE); if (km) { s.ultron = true; s.kit[km[2]] = (s.kit[km[2]] || 0) + 1; }
        const mm = inp.match(/(?:ultron-max|ccm|cx)\/modes\/(\w+)\.md/); if (mm) s.modes.add(mm[1]);
      }
    }
    if (e.type === 'user' && m && Array.isArray(m.content)) for (const b of m.content) if (b.type === 'tool_result') {
      const len = typeof b.content === 'string' ? b.content.length : Array.isArray(b.content) ? b.content.reduce((n, c) => n + (c.text ? c.text.length : 0), 0) : 0;
      const name = toolName.get(b.tool_use_id) || '?'; s.results[name] = (s.results[name] || 0) + len;
      s.biggest.push({ tool: name, chars: len });
    }
  }
  for (const u of byMsg.values()) { s.input += u.input_tokens || 0; s.cacheRead += u.cache_read_input_tokens || 0; s.cacheWrite += u.cache_creation_input_tokens || 0; s.output += u.output_tokens || 0; }
  s.biggest = s.biggest.sort((x, y) => y.chars - x.chars).slice(0, 10);
  s.modes = [...s.modes]; s.minutes = s.start ? Math.round((s.end - s.start) / 60000) : 0; s.total = s.input + s.cacheRead + s.cacheWrite + s.output;
  return s;
}
const files = dirs.flatMap((d) => fs.readdirSync(d).filter((f) => f.endsWith('.jsonl')).map((f) => path.join(d, f))).sort((x, y) => fs.statSync(y).mtimeMs - fs.statSync(x).mtimeMs);
const pick = a.session ? files.filter((f) => path.basename(f).startsWith(String(a.session))) : files.slice(0, Number(a.last || 10));
const sessions = pick.map(analyze).filter((s) => s.total > 0 || Object.keys(s.tools).length);
if (a.audit) {
  const { auditTranscript, AUDIT_FIX } = await import('./_audit.mjs');
  const rows = pick.map((f) => ({ id: path.basename(f, '.jsonl'), ...auditTranscript(f) }));
  if (a.json) { console.log(JSON.stringify({ audit: rows })); process.exit(0); }
  const kk = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n));
  const sum = (f) => rows.reduce((n, r) => n + f(r), 0);
  console.log(`tokens audit · ${rows.length} session(s) · tool results ${kk(sum((r) => r.toolChars))} chars, avoidable ${kk(sum((r) => r.wasteChars))} chars (~${kk(Math.round(sum((r) => r.wasteChars) / 3.5))} tokens, each re-sent on every later request)`);
  for (const k of ['reread', 'rewrite', 'rerun', 'bigResult']) { const n = sum((r) => r[k].n); if (n) console.log(`  ${k.padEnd(9)} ${String(n).padStart(4)} × · ${kk(sum((r) => r[k].chars)).padStart(7)} chars · fix: ${AUDIT_FIX[k]}`); }
  const cm = sum((r) => r.cacheMiss.n); if (cm) console.log(`  cacheMiss ${String(cm).padStart(4)} × · ${kk(sum((r) => r.cacheMiss.tokens)).padStart(7)} tokens rewritten to the cache · fix: ${AUDIT_FIX.cacheMiss}`);
  if (!sum((r) => r.wasteChars) && !cm) console.log('  nothing avoidable found');
  process.exit(0);
}
if (!sessions.length) { if (a.json) console.log(JSON.stringify({ summary: { sessions: 0 }, sessions: [] })); else console.log('tokens: NOT_RUN(empty) · transcripts found, but none recorded usage or tool calls'); process.exit(2); }
const k = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n));
const avg = (list, f) => (list.length ? Math.round(list.reduce((n, x) => n + f(x), 0) / list.length) : null);
const withU = sessions.filter((s) => s.ultron); const without = sessions.filter((s) => !s.ultron);
const summary = { sessions: sessions.length, withUltron: withU.length, avgTotalWith: avg(withU, (s) => s.total), avgTotalWithout: avg(without, (s) => s.total), avgOutputWith: avg(withU, (s) => s.output), avgOutputWithout: avg(without, (s) => s.output) };
if (a.json) { console.log(JSON.stringify({ summary, sessions })); process.exit(0); }
say(`tokens · ${sessions.length} session(s) · ${dirs.map((d) => path.basename(d)).join(', ')}`);
say('date        min  turns  fresh-in  cache-rd  cache-wr  output   tools  ultron  heaviest tool results (chars)');
for (const s of sessions) {
  const heavy = Object.entries(s.results).sort((x, y) => y[1] - x[1]).slice(0, 3).map(([t, c]) => `${t} ${k(c)}`).join(', ');
  say(`${new Date(s.start || 0).toISOString().slice(0, 10)}  ${String(s.minutes).padStart(4)}  ${String(s.turns).padStart(5)}  ${k(s.input).padStart(8)}  ${k(s.cacheRead).padStart(8)}  ${k(s.cacheWrite).padStart(8)}  ${k(s.output).padStart(6)}  ${String(Object.values(s.tools).reduce((n, x) => n + x, 0)).padStart(5)}  ${(s.ultron ? (s.modes.join('+') || 'yes') : '-').padEnd(6)}  ${heavy}`);
}
if (a.session && sessions[0]) { say('\nlargest single tool results:'); for (const b of sessions[0].biggest) say(`  ${k(b.chars).padStart(7)} chars  ${b.tool}`); if (Object.keys(sessions[0].kit).length) say(`ultron tools: ${Object.entries(sessions[0].kit).map(([t, n]) => `${t}×${n}`).join(', ')}`); }
if (withU.length && without.length) say(`\naverage per session: with ultron ${k(summary.avgTotalWith)} tokens (output ${k(summary.avgOutputWith)}) · without ${k(summary.avgTotalWithout)} (output ${k(summary.avgOutputWithout)}). Different tasks cost differently: compare like with like.`);
say('Cache reads are billed far cheaper than fresh input; most of a long session is cache reads.');

// ---------- --savings: read the hooks' own decision log (no transcript needed) ----------
function savings() {
  const logs = [path.join(root, '.ultron', 'logs', 'hooks.jsonl'), path.join(process.env.CLAUDE_PLUGIN_DATA || path.join(os.tmpdir(), 'ultron-max'), 'logs', 'hooks.jsonl')];
  const rows = [];
  for (const f of logs) for (const g of [f + '.1', f]) {
    if (!fs.existsSync(g)) continue;
    for (const line of fs.readFileSync(g, 'utf8').split('\n')) { if (!line.trim()) continue; try { rows.push(JSON.parse(line)); } catch {} }
  }
  if (!rows.length) { const msg = 'no hook decisions recorded yet (hooks not installed here, or nothing happened)'; if (a.json) console.log(JSON.stringify({ note: msg })); else console.log(`tokens --savings: NOT_RUN(empty) · ${msg}`); process.exit(2); }
  rows.sort((x, y) => String(x.t).localeCompare(String(y.t)));
  const lastSid = [...rows].reverse().find((r) => r.sid)?.sid;
  const want = a.all ? null : a.session ? String(a.session).slice(0, 12) : lastSid;
  const sel = want ? rows.filter((r) => r.sid === want || (r.sid || '').startsWith(want)) : rows;
  const sum = { squeezed: 0, sqBefore: 0, sqAfter: 0, outlined: 0, outlinedChars: 0, outlineChars: 0, failDumps: 0, failChars: 0, notices: 0, peak: 0, redacted: 0 };
  for (const r of sel) {
    if (r.decision === 'rewrite' && r.rule === 'compress' && r.before) { sum.squeezed++; sum.sqBefore += r.before; sum.sqAfter += r.after || 0; }
    if (r.decision === 'rewrite' && r.rule === 'redact') sum.redacted++;
    if (r.decision === 'deny' && r.rule === 'read-outline') { sum.outlined++; sum.outlinedChars += r.before || 0; sum.outlineChars += r.after || 0; }
    if (r.rule === 'fail-output' && r.missed) { sum.failDumps++; sum.failChars += r.missed; }
    if (r.rule === 'context-notice') { sum.notices++; sum.peak = Math.max(sum.peak, r.context || 0); }
  }
  const tk = (c) => Math.round(c / 3.6);
  const kk = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n));
  const kept = tk(sum.sqBefore - sum.sqAfter);
  if (a.json) { console.log(JSON.stringify({ session: want || 'all', ...sum, keptOutTokens: kept })); process.exit(0); }
  console.log(`tokens --savings · ${want ? 'session ' + want : 'all sessions'} · ${sel.length} hook decisions`);
  console.log(`  command output squeezed: ${sum.squeezed} call(s) · ${kk(sum.sqBefore)} -> ${kk(sum.sqAfter)} chars (~${kk(kept)} tokens kept out of context)`);
  console.log(`  large files outlined instead of read whole: ${sum.outlined} (${kk(sum.outlinedChars)} chars not loaded; outlines ${kk(sum.outlineChars)})`);
  if (sum.failDumps) console.log(`  failed-command dumps that could not be squeezed: ${sum.failDumps} (~${kk(tk(sum.failChars))} tokens): run such commands through q.mjs`);
  if (sum.redacted) console.log(`  outputs with secrets redacted: ${sum.redacted}`);
  if (sum.notices) console.log(`  context notices shown to you: ${sum.notices} (largest context ${kk(sum.peak)} tokens)`);
  console.log('Everything kept out of context is also not re-sent with every later message. Character counts are exact; tokens are estimated at ~3.6 chars each.');
  process.exit(0);
}
