// Waste audit of one Claude Code transcript: where context went that a better habit or an ultron tool would have saved.
// Counts only what the transcript proves (tool inputs, tool-result sizes, usage fields); prints sizes, never content.
//   reread      the same file range read again with no edit to it in between (its text was already in context)
//   rewrite     Write over a file already read in the session (Edit would send only the changed lines)
//   rerun       the same shell command run again with no file edit in between (same tree, same result)
//   bigResult   tool results over 20k characters (shrink at the source: q.mjs, a range read, sym.mjs, Grep limits)
//   cacheMiss   requests that wrote over 20k tokens to the prompt cache after the first one (prefix changed or the cache
//               expired: a model switch, an edited CLAUDE.md or skill list, a pause longer than the cache lifetime)
import fs from 'node:fs';

const textLen = (c) => (typeof c === 'string' ? c.length : Array.isArray(c) ? c.reduce((n, x) => n + (x && typeof x.text === 'string' ? x.text.length : 0), 0) : 0);
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

export function auditTranscript(file) {
  const res = { reread: { n: 0, chars: 0 }, rewrite: { n: 0, chars: 0 }, rerun: { n: 0, chars: 0 }, bigResult: { n: 0, chars: 0 }, cacheMiss: { n: 0, tokens: 0 }, toolChars: 0, requests: 0 };
  const calls = new Map();                // tool_use id -> { name, input, side }
  const readSeen = new Map();             // side|path|offset|limit -> true (cleared on edit to path)
  const everRead = new Set();             // side|path
  const lastCmd = new Map();              // side|command -> true (cleared on any edit)
  const seenMsg = new Set(); let firstReq = true;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue; let e; try { e = JSON.parse(line); } catch { continue; }
    const side = e.isSidechain ? `side:${e.agentId || ''}` : 'main';
    const m = e.message;
    if (e.type === 'system' && /compact/i.test(String(e.subtype || e.content || ''))) { for (const k of [...readSeen.keys()]) if (k.startsWith(side + '|')) readSeen.delete(k); }
    if (e.type === 'assistant' && m) {
      const u = m.usage; const id = m.id || e.uuid;
      if (u && !seenMsg.has(id)) {
        seenMsg.add(id); res.requests++;
        const cw = u.cache_creation_input_tokens || 0;
        if (!firstReq && !e.isSidechain && cw > 20_000) { res.cacheMiss.n++; res.cacheMiss.tokens += cw; }
        if (!e.isSidechain) firstReq = false;
      }
      for (const b of Array.isArray(m.content) ? m.content : []) if (b.type === 'tool_use') calls.set(b.id, { name: b.name, input: b.input || {}, side });
    }
    if (e.type === 'user' && m && Array.isArray(m.content)) for (const b of m.content) {
      if (b.type !== 'tool_result') continue;
      const c = calls.get(b.tool_use_id); if (!c) continue;
      const len = textLen(b.content); res.toolChars += len;
      if (len > 20_000) { res.bigResult.n++; res.bigResult.chars += len; }
      if (b.is_error) continue;
      const fp = String(c.input.file_path || c.input.notebook_path || '');
      if (c.name === 'Read' && fp) {
        const key = `${c.side}|${fp}|${c.input.offset || ''}|${c.input.limit || ''}`;
        if (readSeen.has(key)) { res.reread.n++; res.reread.chars += len; } else readSeen.set(key, true);
        everRead.add(`${c.side}|${fp}`);
      } else if (EDIT_TOOLS.has(c.name) && fp) {
        if (c.name === 'Write' && everRead.has(`${c.side}|${fp}`)) { res.rewrite.n++; res.rewrite.chars += String(c.input.content || '').length; }
        for (const k of [...readSeen.keys()]) if (k.startsWith(`${c.side}|${fp}|`)) readSeen.delete(k);
        for (const k of [...lastCmd.keys()]) if (k.startsWith(c.side + '|')) lastCmd.delete(k);
      } else if (c.name === 'Bash' || c.name === 'PowerShell') {
        const cmd = String(c.input.command || '').trim();
        const mutating = /(^|[;&|]\s*)(git\s+(checkout|reset|pull|merge|rebase|stash|apply)|npm\s+(i|install|ci)|pip\s+install|rm|mv|cp|sed\s+-i|touch|mkdir|tee|>)/.test(cmd) || />\s*\S/.test(cmd);
        const key = `${c.side}|${cmd}`;
        if (!mutating && lastCmd.has(key)) { res.rerun.n++; res.rerun.chars += len; }
        if (mutating) { for (const k of [...lastCmd.keys()]) if (k.startsWith(c.side + '|')) lastCmd.delete(k); for (const k of [...readSeen.keys()]) if (k.startsWith(c.side + '|')) readSeen.delete(k); }
        else lastCmd.set(key, true);
      }
    }
  }
  res.wasteChars = res.reread.chars + res.rewrite.chars + res.rerun.chars;
  return res;
}

export const AUDIT_FIX = {
  reread: 'the read-dedup hook answers a repeat of an unchanged range with one line; keep it on (readDedup)',
  rewrite: 'use Edit/MultiEdit on existing files; the write-advice hook says so once per file',
  rerun: 'run tests through tst.mjs: an unchanged tree returns the cached verdict in one line',
  bigResult: 'q.mjs for commands, Read with offset/limit or sym.mjs read for code, Grep with head_limit',
  cacheMiss: 'keep the prompt prefix stable: no model switch mid-task, no CLAUDE.md or skill edits mid-session, resume within the cache lifetime',
};
