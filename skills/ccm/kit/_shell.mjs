// Shell-aware command parsing for the hooks. Handles quotes, escapes, chaining (&& || ; | & newline),
// redirects, env-var prefixes, wrappers (sudo, env, timeout, nohup, sh -c, bash -c, pwsh -Command, cmd /c, eval),
// subshells and $(...) substitutions, and `cd dir &&` prefixes (tracked as the segment's cwd).
// It is NOT a full shell: heredocs, functions, aliases and variables are not evaluated. When the parse is
// uncertain the caller treats high-risk text conservatively (ask, never silently allow).

const OPS = ['&&', '||', ';;', ';', '|&', '|', '&', '\n'];
const REDIR = /^(\d*>>?|&>>?|>\||<|<<<|\d*>&\d+)$/;

// Split a command string into tokens: { t: 'word'|'op'|'redir', v, quoted, glob }. glob: an unquoted, unescaped * ? or [
// that the shell expands as a file pattern ("*.env" and \*.env stay literal).
// shell: 'posix' (default) | 'powershell' | 'cmd'. In PowerShell and cmd a backslash is a path separator, not an escape;
// PowerShell escapes with a backtick (`), cmd with a caret (^).
export function tokenize(src, { shell = 'posix' } = {}) {
  const ps = shell === 'powershell', win = ps || shell === 'cmd';
  const toks = []; let cur = ''; let quoted = false; let glob = false; let uncertain = false; const subs = [];
  // PowerShell cmdlets (Get-Content, Copy-Item) expand wildcards themselves, quoted or not.
  const push = () => { if (cur !== '' || quoted) toks.push({ t: 'word', v: cur, quoted, glob: glob || (win && /[*?[]/.test(cur)) }); cur = ''; quoted = false; glob = false; };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (!win && c === '\\' && i + 1 < src.length) { if (src[i + 1] === '\n') { i++; continue; } cur += src[++i]; continue; }
    if (ps && c === '`' && i + 1 < src.length) { if (src[i + 1] === '\n') { i++; continue; } cur += src[++i]; continue; }
    if (shell === 'cmd' && c === '^' && i + 1 < src.length) { cur += src[++i]; continue; }
    if (c === "'") { const j = src.indexOf("'", i + 1); if (j < 0) { uncertain = true; cur += src.slice(i + 1); i = src.length; break; } cur += src.slice(i + 1, j); quoted = true; i = j; continue; }
    if (c === '"') {
      let j = i + 1, s = '';
      while (j < src.length && src[j] !== '"') {
        if (!win && src[j] === '\\' && j + 1 < src.length && '"\\$`'.includes(src[j + 1])) { s += src[j + 1]; j += 2; continue; }
        if (ps && src[j] === '`' && j + 1 < src.length) { s += src[j + 1]; j += 2; continue; }
        if (src[j] === '$' && src[j + 1] === '(') { const k = matchParen(src, j + 1); if (k > 0) subs.push(src.slice(j + 2, k)); }
        s += src[j++];
      }
      if (j >= src.length) uncertain = true;
      cur += s; quoted = true; i = j; continue;
    }
    if (!ps && c === '`') { const j = src.indexOf('`', i + 1); if (j > 0) { subs.push(src.slice(i + 1, j)); cur += src.slice(i, j + 1); i = j; continue; } uncertain = true; }
    if (c === '$' && src[i + 1] === '(') { const k = matchParen(src, i + 1); if (k > 0) { subs.push(src.slice(i + 2, k)); cur += src.slice(i, k + 1); i = k; continue; } uncertain = true; }
    if (c === '#' && cur === '' && !quoted) { const j = src.indexOf('\n', i); i = j < 0 ? src.length : j - 1; continue; }
    if (c === '(' || c === ')' || c === '{' || c === '}') { if (cur === '' && !quoted) { push(); toks.push({ t: 'op', v: ';' }); continue; } }
    if (c === ' ' || c === '\t' || c === '\r') { push(); continue; }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (op) {
      // "2>&1" and ">&" are redirects, not background operators
      if (op === '&' && (src[i - 1] === '>' || src[i + 1] === '>')) { cur += c; continue; }
      push(); toks.push({ t: 'op', v: op === '\n' ? ';' : op }); i += op.length - 1; continue;
    }
    if (c === '>' || c === '<') {
      let j = i; while (j < src.length && /[<>&|0-9]/.test(src[j]) && j - i < 4) j++;
      const r = (cur.match(/^\d+$/) ? cur : '') + src.slice(i, j);
      if (cur.match(/^\d+$/)) cur = ''; else push();
      if (r.startsWith('<<') && !r.startsWith('<<<')) uncertain = true; // heredoc
      toks.push({ t: 'redir', v: r }); i = j - 1; continue;
    }
    if (c === '*' || c === '?' || c === '[') glob = true;
    cur += c;
  }
  push();
  return { toks, uncertain, subs };
}
function matchParen(s, open) { let d = 0; for (let k = open; k < s.length; k++) { if (s[k] === '(') d++; else if (s[k] === ')') { d--; if (!d) return k; } } return -1; }

const WRAPPERS = new Set(['sudo', 'doas', 'time', 'nohup', 'exec', 'command', 'builtin', 'nice', 'ionice', 'stdbuf', 'unbuffer', 'xargs', 'caffeinate']);
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'pwsh', 'powershell', 'powershell.exe', 'pwsh.exe', 'cmd', 'cmd.exe']);
const base = (w) => String(w || '').replace(/\\/g, '/').split('/').pop().toLowerCase();

// Parse into executable segments: { argv, env, cwd, background, bounded, redirects:[{op,target}], pipeIn, via, globs }
// globs: the words of this segment that the shell expands as file patterns.
export function parseCommand(src, { depth = 0, cwd = '.', shell = 'posix' } = {}) {
  const { toks, uncertain: u0, subs } = tokenize(String(src || ''), { shell });
  const segs = []; let uncertain = u0; let cur = null; let curCwd = cwd;
  const start = () => { cur = { argv: [], env: {}, cwd: curCwd, background: false, bounded: false, redirects: [], pipeIn: false, via: depth ? 'nested' : null, globs: new Set() }; };
  start();
  const close = (op) => {
    if (cur.argv.length || cur.redirects.length) segs.push(cur);
    const prev = cur; start();
    if (op === '|' || op === '|&') cur.pipeIn = true;
    if (op === '&') prev.background = true;
  };
  for (let i = 0; i < toks.length; i++) {
    const tk = toks[i];
    if (tk.t === 'op') { close(tk.v); continue; }
    if (tk.t === 'redir') { const nx = toks[i + 1]; if (nx && nx.t === 'word' && !/^&\d$/.test(tk.v)) { cur.redirects.push({ op: tk.v, target: nx.v }); if (nx.glob) cur.globs.add(nx.v); i++; } else cur.redirects.push({ op: tk.v, target: '' }); continue; }
    if (!cur.argv.length && !tk.quoted && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tk.v)) { const k = tk.v.indexOf('='); cur.env[tk.v.slice(0, k)] = tk.v.slice(k + 1); continue; }
    if (tk.glob) cur.globs.add(tk.v);
    cur.argv.push(tk.v);
  }
  close(';');
  // unwrap wrappers and nested shells; track cd
  const out = [];
  for (const s of segs) {
    let a = s.argv.slice();
    for (let guard = 0; guard < 6 && a.length; guard++) {
      const b = base(a[0]);
      if (b === 'env' || b === 'cross-env' || b === 'cross-env-shell') { a.shift(); while (a.length && (/^-/.test(a[0]) || /^[A-Za-z_]\w*=/.test(a[0]))) { const w = a.shift(); if (/^-u$/.test(w)) a.shift(); else if (/=/.test(w)) s.env[w.split('=')[0]] = w.split('=').slice(1).join('='); } continue; }
      if (b === 'timeout' || b === 'gtimeout') { s.bounded = true; a.shift(); while (a.length && /^-/.test(a[0])) { const w = a.shift(); if (/^-(s|k)$/.test(w)) a.shift(); } if (a.length && /^\d+(\.\d+)?[smhd]?$/.test(a[0])) a.shift(); continue; }
      // package runners: npx x, bunx x, pnpm exec|dlx x, yarn exec|dlx x, npm exec -- x, bun x x
      if (b === 'npx' || b === 'bunx' || b === 'pnpx' || ((b === 'pnpm' || b === 'yarn') && /^(exec|dlx)$/.test(a[1] || '')) || (b === 'npm' && /^(exec|x)$/.test(a[1] || '')) || (b === 'bun' && a[1] === 'x')) {
        s.runner = b; a.shift(); if (b !== 'npx' && b !== 'bunx' && b !== 'pnpx') a.shift();
        while (a.length && /^-/.test(a[0])) { const w = a.shift(); if (/^(-p|--package|-c|--call)$/.test(w) && a.length) a.shift(); if (w === '--') break; }
        continue;
      }
      if (WRAPPERS.has(b)) { a.shift(); while (a.length && /^-/.test(a[0])) { const w = a.shift(); if (/^-(n|u|g|c|I|L|P|n)$/.test(w) && a.length) a.shift(); } continue; }
      break;
    }
    s.argv = a;
    const b0 = base(a[0]);
    if (b0 === 'cd' || b0 === 'pushd' || b0 === 'set-location' || b0 === 'sl') { curCwd = a[1] ? joinCwd(curCwd, a[1]) : curCwd; for (const later of segs.slice(segs.indexOf(s) + 1)) if (later.cwd === cwd || later.cwd === s.cwd) later.cwd = curCwd; out.push(s); continue; }
    if (SHELLS.has(b0) || b0 === 'eval' || b0 === 'invoke-expression' || b0 === 'iex') {
      let code = null;
      if (b0 === 'eval' || b0 === 'invoke-expression' || b0 === 'iex') code = a.slice(1).join(' ');
      else { const k = a.findIndex((w) => /^(-c|-command|\/c|\/k|-encodedcommand)$/i.test(w)); if (k >= 0) code = a.slice(k + 1).join(' '); else if (a.length > 1 && /^-?-?(file|f)$/i.test(a[1]) === false && /\.(sh|ps1|bat|cmd)$/i.test(a[1] || '')) code = null; }
      if (code && /^-encodedcommand$/i.test(a.find((w) => /^-encodedcommand$/i.test(w)) || '')) { uncertain = true; out.push(s); continue; }
      if (code && depth < 3) { const inner = parseCommand(code, { depth: depth + 1, cwd: s.cwd, shell: /^(pwsh|powershell)/.test(b0) ? 'powershell' : /^cmd/.test(b0) ? 'cmd' : 'posix' }); uncertain = uncertain || inner.uncertain; for (const x of inner.segments) out.push({ ...x, via: b0, bounded: x.bounded || s.bounded }); continue; }
    }
    out.push(s);
  }
  for (const sub of subs) if (depth < 3) { const inner = parseCommand(sub, { depth: depth + 1, cwd, shell }); uncertain = uncertain || inner.uncertain; for (const x of inner.segments) out.push({ ...x, via: '$()' }); }
  return { segments: out, uncertain };
}
function joinCwd(cwd, dir) {
  const d = dir.replace(/\\/g, '/');
  if (/^([A-Za-z]:\/|\/|~)/.test(d)) return d;
  return (cwd === '.' ? d : cwd + '/' + d).replace(/\/\.\//g, '/');
}
export const cmdName = (seg) => base(seg.argv[0]).replace(/\.(exe|cmd|bat|ps1)$/, '');
export const flagsOf = (argv) => argv.filter((w) => /^-/.test(w));
export const hasShortFlag = (argv, ch) => argv.some((w) => /^-[A-Za-z]+$/.test(w) && w.includes(ch));
export const positional = (argv) => argv.slice(1).filter((w) => !/^-/.test(w));
