// Structural outline of a source or text file: top-level symbols with line numbers, so a large file can be read by range
// instead of whole. Regex based (no parser): good enough to choose an offset, never used to judge code correctness.
import path from 'node:path';

const JS = /^(\s*)(export\s+)?(default\s+)?(declare\s+)?(abstract\s+)?(async\s+)?(function\*?|class|interface|type|enum|namespace|module)\s+([\w$]+)|^(\s*)(export\s+)?(const|let|var)\s+([\w$]+)\s*(:[^=]+)?=\s*(async\s+)?(\(|function|class|[\w$]+\s*=>|React\.|styled|createSlice|defineStore|z\.)|^(\s*)(describe|it|test)(\.\w+)?\(\s*(['"`])(.{1,80}?)\19|^(\s{2,4})(?!(?:if|for|while|switch|catch|else|return|do|try|with|await|yield|new|throw)\b)(public\s+|private\s+|protected\s+|static\s+|readonly\s+|async\s+|get\s+|set\s+)*([\w$]+)\s*\([^)]*\)\s*(:\s*[^{]+)?\{\s*$|^(\s*)export\s+default\s+/;
const PY = /^(\s*)(async\s+)?(def|class)\s+(\w+)/;
const GO = /^(func)\s+(\([^)]*\)\s*)?(\w+)|^(type)\s+(\w+)\s+(struct|interface)/;
const RS = /^(\s*)(pub(\([\w:]+\))?\s+)?(async\s+)?(fn|struct|enum|trait|impl|mod|type|const|static|macro_rules!)\s*(<[^>]*>\s*)?([\w:<> ,]+?)(\s*\{|\s*\(|\s*;|\s*=|\s+for\s|\s+where|<|$)/;
const JAVA = /^(\s*)((public|private|protected|internal|static|final|abstract|sealed|override|open|data|suspend|async|virtual|partial)\s+)*(class|interface|enum|record|object|struct|fun|void|[\w<>[\],?]+)\s+(\w+)\s*(\(|\{|:|<|extends|implements|$)/;
const PHP = /^(\s*)((public|private|protected|static|abstract|final)\s+)*(function|class|interface|trait|enum)\s+(\w+)/;
const RB = /^(\s*)(def|class|module)\s+([\w.:?!]+)/;
const CSS = /^([^\s@{}][^{]{0,120})\{\s*$|^(@media[^{]{0,100}|@layer[^{]{0,60}|@keyframes\s+\w+)\s*\{/;
const SQL = /^\s*(create|alter)\s+(or\s+replace\s+)?(table|view|function|procedure|index|trigger|type)\s+(if\s+not\s+exists\s+)?([\w."]+)/i;
const MD = /^(#{1,4})\s+(.+)$/;

export function langOf(file) {
  const e = path.extname(file).toLowerCase();
  if (/^\.(m?[jt]sx?|cjs|cts|mts|vue|svelte|astro)$/.test(e)) return 'js';
  if (e === '.py' || e === '.pyi') return 'py';
  if (e === '.go') return 'go';
  if (e === '.rs') return 'rs';
  if (/^\.(java|kt|kts|scala|cs|swift|dart|c|cc|cpp|h|hpp)$/.test(e)) return 'java';
  if (e === '.php') return 'php';
  if (e === '.rb') return 'rb';
  if (/^\.(css|scss|sass|less)$/.test(e)) return 'css';
  if (e === '.sql' || e === '.prisma') return 'sql';
  if (/^\.(md|mdx|markdown|rst|txt)$/.test(e)) return 'md';
  if (e === '.json') return 'json';
  if (/^\.(ya?ml|toml|ini|env)$/.test(e)) return 'yaml';
  if (/^\.(html?|xml|svg)$/.test(e)) return 'html';
  return 'other';
}

export function symbols(lines, lang) {
  const out = []; let inBlock = false; let fence = false;
  const push = (i, depth, text) => out.push({ line: i + 1, depth, text: text.replace(/\s+/g, ' ').trim().slice(0, 110) });
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (lang === 'md') { if (/^(```|~~~)/.test(l)) fence = !fence; if (!fence) { const m = l.match(MD); if (m) push(i, m[1].length - 1, l); } continue; }
    if (/^\s*(\/\*|""")/.test(l) && !/\*\/|""".*"""/.test(l.replace(/^\s*(\/\*|""")/, ''))) inBlock = true;
    if (inBlock) { if (/\*\/|"""/.test(l)) inBlock = false; continue; }
    if (/^\s*(\/\/|#(?!\[)|--|\*)/.test(l) && lang !== 'css') continue;
    let m;
    if (lang === 'js' && (m = l.match(JS))) { const ind = (m[1] ?? m[9] ?? m[16] ?? m[21] ?? m[25] ?? '').length; if (m[12] !== undefined && ind > 0) continue; if (ind <= 4) push(i, ind > 0 ? 1 : 0, l.replace(/\s*\{\s*$/, '').replace(/=\s*(async\s+)?\(.*$/, '= (…)')); }
    else if (lang === 'py' && (m = l.match(PY))) { if (m[1].length <= 4) push(i, m[1].length ? 1 : 0, l.replace(/:\s*$/, '')); }
    else if (lang === 'go' && (m = l.match(GO))) push(i, 0, l.replace(/\s*\{\s*$/, ''));
    else if (lang === 'rs' && (m = l.match(RS))) { if (m[1].length <= 4) push(i, m[1].length ? 1 : 0, l.replace(/\s*\{\s*$/, '')); }
    else if (lang === 'java' && (m = l.match(JAVA)) && !/^\s*(return|new|else|throw|case)\b/.test(l) && /[({]\s*$|\(|class|interface|enum|record|struct/.test(l)) { if (m[1].length <= 8) push(i, m[1].length > 0 ? 1 : 0, l.replace(/\s*\{\s*$/, '')); }
    else if (lang === 'php' && (m = l.match(PHP))) push(i, m[1].length ? 1 : 0, l.replace(/\s*\{\s*$/, ''));
    else if (lang === 'rb' && (m = l.match(RB))) { if (m[1].length <= 4) push(i, m[1].length ? 1 : 0, l); }
    else if (lang === 'css' && (m = l.match(CSS))) push(i, 0, l.replace(/\s*\{\s*$/, ''));
    else if (lang === 'sql' && (m = l.match(SQL) || l.match(/^\s*(model|enum|type|view)\s+(\w+)\s*\{/))) push(i, 0, l.replace(/\s*[({]\s*$/, ''));
    else if (lang === 'json' && (m = l.match(/^(\s{2}|\t)"([^"]+)"\s*:/))) push(i, 0, `"${m[2]}"`);
    else if (lang === 'yaml' && (m = l.match(/^([A-Za-z_][\w.-]*)\s*[:=]/) || l.match(/^\[([^\]]+)\]/))) push(i, 0, l.replace(/:\s.*$/, ':'));
    else if (lang === 'html' && (m = l.match(/^\s{0,4}<(head|body|header|main|section|footer|nav|article|aside|form|template|script|style)\b[^>]*>/i))) push(i, 0, l.trim().slice(0, 90));
  }
  return out;
}

/**
 * outline(file, text, { maxChars }) -> { lines, bytes, lang, entries, text }
 * text is ready to show: "<n> lines" header plus "line: symbol" rows, capped at maxChars.
 */
export function outline(file, text, { maxChars = 3200 } = {}) {
  const lines = String(text).split(/\r?\n/);
  const lang = langOf(file);
  const syms = symbols(lines, lang);
  const width = String(lines.length).length;
  const row = (s) => `${String(s.line).padStart(width)}: ${'  '.repeat(Math.min(s.depth, 3))}${s.text}`;
  let rows = syms.map(row);
  let note = '';
  const budget = maxChars - 200;
  if (rows.join('\n').length > budget) {
    const top = syms.filter((s) => s.depth === 0).map(row);
    if (top.length && top.join('\n').length <= budget) { rows = top; note = ` (top level only; ${syms.length - top.length} nested symbols hidden)`; }
    else {
      const src = top.length ? top : rows; const head = []; const tail = []; let n = 0;
      for (let i = 0; i < src.length && n < budget * 0.7; i++) { head.push(src[i]); n += src[i].length + 1; }
      for (let i = src.length - 1; i >= head.length && n < budget; i--) { tail.unshift(src[i]); n += src[i].length + 1; }
      rows = [...head, `… ${src.length - head.length - tail.length} more symbols (Grep for a name) …`, ...tail]; note = ' (abridged)';
    }
  }
  if (!rows.length) {
    // no recognizable structure: a coarse map every ~10% of the file, so an offset can still be chosen
    const step = Math.max(1, Math.floor(lines.length / 10));
    for (let i = 0; i < lines.length; i += step) { const t = lines[i].trim(); if (t) rows.push(`${String(i + 1).padStart(width)}: ${t.slice(0, 100)}`); }
    note = ' (no symbols recognized; sampled lines)';
  }
  return { lines: lines.length, bytes: Buffer.byteLength(String(text)), lang, entries: syms.length, text: `outline${note}:\n${rows.join('\n')}` };
}
