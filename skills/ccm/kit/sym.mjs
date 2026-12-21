#!/usr/bin/env node
// Symbol-level reads without a language server (cloud sessions have none): print one function or class instead of a
// whole file, find where a name is defined, or list where it is used, grouped by file. Regex outline + brace/indent
// matching: precise enough to save a whole-file Read; when it cannot find a body it says so (then Read with a range).
// Usage: node sym.mjs read <file> <name> [--context 0]     the body of <name> in <file>, with line numbers
//        node sym.mjs def <name> [dir] [--max 10]           where <name> is defined (file:line and signature)
//        node sym.mjs refs <name> [dir] [--max 40]          uses of <name>, grouped by file, 3 lines per file
//        node sym.mjs list <file>                           the symbols of <file> with their line ranges
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, findRoot, walk, relPath } from './_lib.mjs';
import { langOf, symbols } from './_outline.mjs';

const a = parseArgs(process.argv.slice(2), ['json']);
const [verb, x, y] = a._;
const usage = () => { console.log('usage: node sym.mjs read <file> <name> | def <name> [dir] | refs <name> [dir] | list <file>'); process.exit(2); };
if (!verb || !x) usage();
const CODE = /\.(m?[jt]sx?|cjs|cts|mts|vue|svelte|py|pyi|go|rs|java|kt|kts|scala|cs|swift|dart|c|cc|cpp|h|hpp|php|rb|ex|exs|lua|sql|prisma)$/i;
const BRACES = new Set(['js', 'go', 'rs', 'java', 'php', 'css']);
const idRe = (n) => new RegExp(`(^|[^\\w$])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w$])`);

/** [start, end] (1-based, inclusive) of the symbol that starts at line `start`. */
function span(lines, start, lang, syms) {
  const i0 = start - 1;
  if (BRACES.has(lang)) {
    let depth = 0, opened = false;
    for (let i = i0; i < Math.min(lines.length, i0 + 3000); i++) {
      const l = lines[i].replace(/(["'`])(?:\\.|(?!\1).)*\1/g, '""').replace(/\/\/.*$/, '');
      for (const ch of l) { if (ch === '{') { depth++; opened = true; } else if (ch === '}') depth--; }
      if (opened && depth <= 0) return [start, i + 1];
      if (!opened && /;\s*$/.test(l) && depth === 0) return [start, i + 1]; // declaration without a body
    }
  }
  if (lang === 'py' || lang === 'rb' || lang === 'yaml') {
    const ind = (s) => s.match(/^\s*/)[0].length; const base = ind(lines[i0]); let end = i0;
    for (let i = i0 + 1; i < lines.length; i++) {
      const l = lines[i]; if (!l.trim()) continue;
      if (ind(l) <= base && !/^\s*(\)|\]|\}|end\b)/.test(l)) break;
      end = i; if (lang === 'rb' && ind(l) === base && /^\s*end\b/.test(l)) break;
    }
    return [start, end + 1];
  }
  const next = syms.find((s) => s.line > start && s.depth <= 0);
  return [start, next ? next.line - 1 : lines.length];
}
const fileSyms = (abs) => {
  const text = fs.readFileSync(abs, 'utf8'); const lines = text.split(/\r?\n/); const lang = langOf(abs);
  return { lines, lang, syms: symbols(lines, lang) };
};

if (verb === 'list') {
  const abs = path.resolve(x); const { lines, lang, syms } = fileSyms(abs);
  console.log(`${relPath(process.cwd(), abs)}: ${lines.length} lines, ${syms.length} symbols`);
  for (const s of syms) { const [b, e] = span(lines, s.line, lang, syms); console.log(`  ${String(b).padStart(5)}-${String(e).padEnd(5)} ${'  '.repeat(s.depth)}${s.text}`); }
  process.exit(0);
}

if (verb === 'read') {
  if (!y) usage();
  const abs = path.resolve(x); if (!fs.existsSync(abs)) { console.log(`sym: no such file ${x}`); process.exit(2); }
  const { lines, lang, syms } = fileSyms(abs); const re = idRe(y);
  const hits = syms.filter((s) => re.test(s.text));
  if (!hits.length) {
    const near = syms.slice(0, 12).map((s) => `${s.line}: ${s.text}`).join('\n  ');
    console.log(`sym: "${y}" is not a symbol the outline recognizes in ${x} (${lines.length} lines). Symbols:\n  ${near}\nUse Grep for "${y}" or Read with offset/limit.`);
    process.exit(1);
  }
  const ctx = Number(a.context ?? 0); let printed = 0;
  for (const h of hits.slice(0, 3)) {
    let [b, e] = span(lines, h.line, lang, syms);
    // Include decorators/doc comments just above the symbol.
    while (b > 1 && /^\s*(@\w|\/\/\/|\/\*\*|\*|#\[|\/\/)/.test(lines[b - 2]) && h.line - b < 30) b--;
    b = Math.max(1, b - ctx); const cap = Math.min(e, b + 399);
    console.log(`${relPath(process.cwd(), abs)}:${b}-${cap}${cap < e ? ` (first 400 of ${e - b + 1} lines; Read with offset ${cap + 1} for the rest)` : ''}`);
    for (let i = b; i <= cap; i++) console.log(`${String(i).padStart(5)}\t${lines[i - 1]}`);
    printed += cap - b + 1;
  }
  if (hits.length > 3) console.log(`(${hits.length - 3} more definitions named ${y}; sym.mjs list ${x})`);
  process.exit(0);
}

if (verb === 'def' || verb === 'refs') {
  const root = path.resolve(y || findRoot()); const re = idRe(x); const max = Number(a.max) || (verb === 'def' ? 10 : 40);
  const out = []; let files = 0; let capped = false;
  walk(root, (abs, rel) => {
    if (!CODE.test(rel)) return; if (out.length >= max * 4) { capped = true; return; }
    let text; try { text = fs.readFileSync(abs, 'utf8'); } catch { return; }
    if (!text.includes(x)) return; files++;
    const lines = text.split(/\r?\n/);
    if (verb === 'def') { for (const s of symbols(lines, langOf(abs))) if (re.test(s.text)) out.push(`${rel}:${s.line}  ${s.text}`); }
    else { const hit = []; lines.forEach((l, i) => { if (re.test(l)) hit.push(i + 1); }); if (hit.length) out.push({ rel, hit, lines }); }
  }, { maxSize: 1_000_000 });
  if (verb === 'def') {
    console.log(out.length ? out.slice(0, max).join('\n') : `sym: no definition of "${x}" recognized under ${relPath(process.cwd(), root)} (${files} files mention it; try refs)`);
    process.exit(out.length ? 0 : 1);
  }
  out.sort((p, q) => q.hit.length - p.hit.length);
  const total = out.reduce((n, o) => n + o.hit.length, 0);
  console.log(`sym refs "${x}": ${total} uses in ${out.length} files${capped ? ` (scan stopped at ${max * 4} files with uses: counts may be partial; pass a narrower dir or --max)` : ''}`);
  for (const o of out.slice(0, max)) {
    console.log(`${o.rel} (${o.hit.length}): lines ${o.hit.slice(0, 12).join(',')}${o.hit.length > 12 ? ',…' : ''}`);
    for (const n of o.hit.slice(0, 3)) console.log(`  ${String(n).padStart(5)}  ${o.lines[n - 1].trim().slice(0, 140)}`);
  }
  if (out.length > max) console.log(`… ${out.length - max} more files (--max ${out.length})`);
  process.exit(out.length ? 0 : 1);
}
usage();
