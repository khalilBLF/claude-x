// Context-economy helpers shared by the hook and tokens.mjs: where logs and per-session state live (inside the project
// only when it opted in), and how full the conversation is, read from the session transcript's last usage record.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { ultronDir } from './_lib.mjs';

const projectKey = (root) => path.basename(path.resolve(root)).replace(/[^\w.-]/g, '_').slice(0, 40) + '-' + crypto.createHash('sha1').update(path.resolve(root)).digest('hex').slice(0, 10);
const outsideBase = () => process.env.CLAUDE_PLUGIN_DATA || path.join(os.tmpdir(), 'ultron-max');

/** Folder for full command logs. Opted-in projects: .ultron/logs; otherwise outside the project. */
export function logDir(root, optedIn) {
  if (optedIn) return ultronDir(root, 'logs');
  const d = path.join(outsideBase(), 'logs', projectKey(root));
  fs.mkdirSync(d, { recursive: true });
  return d;
}

/** Keep only the newest `keep` files that start with `prefix` in a log folder (best effort). */
export function pruneLogs(dir, prefix = 'bash-', keep = 80) {
  try {
    const files = fs.readdirSync(dir).filter((f) => f.startsWith(prefix)).map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t);
    for (const x of files.slice(keep)) fs.rmSync(path.join(dir, x.f), { force: true });
  } catch {}
}

/** Per-session scratch state (one file per project; reset when the session id changes). */
export function sessionState(root, sid, optedIn) {
  const file = optedIn ? path.join(ultronDir(root), 'session.json') : path.join(outsideBase(), 'sessions', projectKey(root) + '.json');
  const id = String(sid || 'none');
  const read = () => { try { const s = JSON.parse(fs.readFileSync(file, 'utf8')); return s && s.sid === id ? s : { sid: id }; } catch { return { sid: id }; } };
  return {
    get: read,
    // Parallel tool calls run hooks at the same time: write to a temp file and rename, so a reader never sees a half
    // written file (a parse error would reset every session record).
    set(patch) {
      const s = { ...read(), ...patch, sid: id };
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(s));
        try { fs.renameSync(tmp, file); } catch { fs.writeFileSync(file, JSON.stringify(s)); try { fs.rmSync(tmp, { force: true }); } catch {} }
      } catch {}
      return s;
    },
  };
}

/**
 * Tokens in the conversation at the last request, from the transcript's last main-thread assistant usage:
 * input + cache read + cache creation. Reads only the tail of the file. Returns null when unknown.
 */
export function contextTokens(transcriptPath, { tailBytes = 768 * 1024 } = {}) {
  if (!transcriptPath) return null;
  const p = String(transcriptPath).replace(/^~(?=$|[\\/])/, os.homedir());
  let fd;
  try {
    fd = fs.openSync(p, 'r');
    const size = fs.fstatSync(fd).size; const start = Math.max(0, size - tailBytes);
    const buf = Buffer.alloc(size - start); fs.readSync(fd, buf, 0, buf.length, start);
    const lines = buf.toString('utf8').split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      const l = lines[i]; if (!l.includes('"usage"')) continue;
      let e; try { e = JSON.parse(l); } catch { continue; }
      if (e.type !== 'assistant' || e.isSidechain || !e.message || !e.message.usage) continue;
      const u = e.message.usage;
      const tokens = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
      if (tokens > 0) return { tokens, model: e.message.model || null };
    }
  } catch {} finally { if (fd !== undefined) try { fs.closeSync(fd); } catch {} }
  return null;
}

/** The auto-compact window in effect, when it can be known from settings or the environment; else null. */
export function compactWindow(root) {
  const env = String(process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW || '').trim().toLowerCase();
  const m = env.match(/^(\d+(?:\.\d+)?)([km])?$/);
  if (m) { const n = parseFloat(m[1]) * (m[2] === 'm' ? 1e6 : m[2] === 'k' ? 1e3 : (parseFloat(m[1]) <= 1000 ? 1e3 : 1)); if (n >= 100_000) return Math.round(n); }
  for (const f of ['settings.local.json', 'settings.json']) {
    try { const s = JSON.parse(fs.readFileSync(path.join(root, '.claude', f), 'utf8')); if (Number(s.autoCompactWindow) >= 100_000) return Number(s.autoCompactWindow); } catch {}
  }
  return null;
}

export const approxTokens = (chars) => Math.round(Number(chars || 0) / 3.6);
export const fmtK = (n) => (n >= 10_000 ? Math.round(n / 1000) + 'k' : n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n));
