#!/usr/bin/env node
// RTL source lint: physical left/right styling that breaks mirrored (Arabic, Hebrew, Persian, Urdu) layouts.
// Usage: node rtl.mjs [dir] [--force] [--json] [--max 80]
// Runs when the project targets RTL (dir="rtl", lang ar/he/fa/ur, an RTL locale in i18n config) or with --force.
// Flags, with the logical replacement:
//   CSS: margin-left|right, padding-left|right, left:|right: offsets, border-left|right, border-*-left|right-radius,
//        text-align: left|right, float: left|right
//   Tailwind: ml- mr- pl- pr- left- right- text-left text-right float-left float-right rounded-l/r(-*) border-l/r
//             space-x-* without rtl:space-x-reverse, scroll-ml/mr, translate-x on icons that point a direction
//   Icons: arrow/chevron left|right used for back/next without a mirrored variant or rtl: flip
// Allowed on purpose: lines with `ultron-ignore rtl: reason`, rtl:/ltr: variants, and [dir=...] or :dir() selectors.
// Verdict: PASS (none) · WARN-only report (exit 0, the list is advisory) · NOT_RUN(not_applicable) when the project is not RTL.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, findRoot, walk, readText, writeState, PASS, NOT_RUN, verdict, fmtVerdict } from './_lib.mjs';

const a = parseArgs(process.argv.slice(2), ['force', 'json']);
const root = path.resolve(a._[0] || findRoot());
const MAX = Number(a.max || 80);
const say = (s) => { if (!a.json) console.log(s); };

const probe = []; walk(root, (abs, rel) => { if (/\.(m?[jt]sx?|html|vue|svelte|astro|py|json)$/.test(rel) && !/(^|\/)(node_modules|dist|build|\.next|out|coverage|vendor)\//.test(rel)) probe.push(rel); });
const files = []; walk(root, (abs, rel) => { if (/\.(css|scss|sass|less|tsx|jsx|vue|svelte|astro|html|mdx)$/.test(rel) && !/(^|\/)(node_modules|dist|build|\.next|out|coverage|vendor|public\/build)\//.test(rel) && !/\.min\./.test(rel)) files.push(rel); });
const rtlTarget = a.force || probe.slice(0, 4000).some((rel) => /dir=["'{]?\s*["']?rtl|lang=["']?(ar|he|fa|ur)\b|locale[^\n]{0,40}["'](ar|he|fa|ur)(-[A-Z]{2})?["']/.test(readText(path.join(root, rel)) || ''))
  || ['next.config.js', 'next.config.mjs', 'next.config.ts', 'i18n.config.ts', 'i18n.ts'].some((f) => /["'](ar|he|fa|ur)(-[A-Z]{2})?["']/.test(readText(path.join(root, f)) || ''));
if (!rtlTarget) { const v = verdict(NOT_RUN, 'not_applicable', 'no RTL target found (dir="rtl", lang="ar", an Arabic locale); use --force to lint anyway'); if (a.json) console.log(JSON.stringify({ verdict: v, findings: [] })); else say(`rtl: ${fmtVerdict(v)} · ${v.detail}`); process.exit(2); }

const CSS_RULES = [
  [/\bmargin-(left|right)\s*:/i, (m) => `margin-${m[1]} → margin-inline-${m[1] === 'left' ? 'start' : 'end'}`],
  [/\bpadding-(left|right)\s*:/i, (m) => `padding-${m[1]} → padding-inline-${m[1] === 'left' ? 'start' : 'end'}`],
  [/(^|[\s;{])(left|right)\s*:\s*-?[\d.]/i, (m) => `${m[2]}: → inset-inline-${m[2] === 'left' ? 'start' : 'end'}:`],
  [/\bborder-(left|right)(-width|-color|-style)?\s*:/i, (m) => `border-${m[1]}${m[2] || ''} → border-inline-${m[1] === 'left' ? 'start' : 'end'}${m[2] || ''}`],
  [/\bborder-(top|bottom)-(left|right)-radius\s*:/i, (m) => `border-${m[1]}-${m[2]}-radius → border-${m[1] === 'top' ? 'start' : 'end'}-${m[2] === 'left' ? 'start' : 'end'}-radius`],
  [/\btext-align\s*:\s*(left|right)\b/i, (m) => `text-align: ${m[1]} → text-align: ${m[1] === 'left' ? 'start' : 'end'}`],
  [/\bfloat\s*:\s*(left|right)\b/i, (m) => `float: ${m[1]} → float: inline-${m[1] === 'left' ? 'start' : 'end'}`],
];
const TW = /(?<![\w:-])(?!rtl:|ltr:)(-?(?:ml|mr|pl|pr|scroll-ml|scroll-mr|scroll-pl|scroll-pr)-[\w.[\]/-]+|-?(?:left|right)-[\w.[\]/-]+|text-(?:left|right)|float-(?:left|right)|rounded-(?:l|r|tl|tr|bl|br)(?:-[\w[\]]+)?|border-(?:l|r)(?:-[\w[\]]+)?)(?![\w-])/g;
const TW_FIX = (c) => c.replace(/^(-?)ml-/, '$1ms-').replace(/^(-?)mr-/, '$1me-').replace(/^pl-/, 'ps-').replace(/^pr-/, 'pe-').replace(/^scroll-m([lr])-/, (_, s) => `scroll-m${s === 'l' ? 's' : 'e'}-`).replace(/^scroll-p([lr])-/, (_, s) => `scroll-p${s === 'l' ? 's' : 'e'}-`)
  .replace(/^(-?)left-/, '$1start-').replace(/^(-?)right-/, '$1end-').replace(/^text-left$/, 'text-start').replace(/^text-right$/, 'text-end').replace(/^float-left$/, 'float-start').replace(/^float-right$/, 'float-end')
  .replace(/^rounded-l\b/, 'rounded-s').replace(/^rounded-r\b/, 'rounded-e').replace(/^rounded-tl\b/, 'rounded-ss').replace(/^rounded-tr\b/, 'rounded-se').replace(/^rounded-bl\b/, 'rounded-es').replace(/^rounded-br\b/, 'rounded-ee').replace(/^border-l\b/, 'border-s').replace(/^border-r\b/, 'border-e');
const ICON = /\b(ArrowLeft|ArrowRight|ChevronLeft|ChevronRight|chevron-(?:left|right)|arrow-(?:left|right)|CaretLeft|CaretRight)\b/;

const findings = [];
for (const rel of files) {
  if (findings.length >= MAX) break;
  const text = readText(path.join(root, rel)) || ''; const lines = text.split('\n');
  const isStyle = /\.(css|scss|sass|less)$/.test(rel);
  lines.forEach((l, i) => {
    if (findings.length >= MAX || /ultron-ignore\s+rtl\b/.test(l) || /ultron-ignore\s+rtl\b/.test(lines[i - 1] || '')) return;
    if (/\[dir=|:dir\(|\bdir\s*=\s*["']ltr/.test(l)) return;
    if (isStyle || /<style|style=\{\{|styled\.|css`/.test(l) || /\.(vue|svelte|astro|html)$/.test(rel)) {
      for (const [re, fix] of CSS_RULES) { const m = l.match(re); if (m && !(isStyle && /^\s*(\/\/|\/\*|\*)/.test(l))) { findings.push({ file: rel, line: i + 1, found: m[0].trim(), fix: fix(m) }); } }
    }
    if (!isStyle && /class(Name)?\s*=|\bcn\(|\bclsx\(|\btw`|class:list/.test(l)) {
      for (const m of l.matchAll(TW)) {
        const c = m[1]; const prev = l.slice(Math.max(0, m.index - 4), m.index);
        if (/rtl:|ltr:/.test(prev)) continue;
        if (/^-?(left|right)-(0|1\/2|full|auto)$/.test(c) && /-translate-x|inset-x|left-0 right-0|right-0 left-0/.test(l)) continue; // centered or full-width positioning is symmetric
        findings.push({ file: rel, line: i + 1, found: c, fix: `${c} → ${TW_FIX(c)}` });
      }
      if (/\bspace-x-\d/.test(l) && !/rtl:space-x-reverse/.test(l)) findings.push({ file: rel, line: i + 1, found: 'space-x-*', fix: 'space-x-* → gap-* on a flex/grid container (or add rtl:space-x-reverse)' });
    }
    const ic = l.match(ICON);
    if (ic && !/rtl:(-?scale-x|rotate)|rtl-flip|scale-x-\[-1\]|ltr:|dir\s*===?\s*["']rtl/.test(l)) findings.push({ file: rel, line: i + 1, found: ic[1], fix: 'directional icon: flip it in RTL (rtl:-scale-x-100) or pick by direction (back/next must point the reading way)' });
  });
}
const v = findings.length ? verdict(PASS, null, `${findings.length} physical left/right usage(s) to review${findings.length >= MAX ? ` (first ${MAX})` : ''}: advisory, verify with "check rtl" in flows and the RTL screenshots`) : verdict(PASS, null, `${files.length} file(s), no physical left/right styling`);
writeState(root, { lastRtl: { at: new Date().toISOString(), verdict: v, count: findings.length } });
if (a.json) console.log(JSON.stringify({ verdict: v, findings }));
else { for (const f of findings) say(`WARN ${f.file}:${f.line}  ${f.fix}`); say(`rtl: ${fmtVerdict(v)}${v.detail ? ` · ${v.detail}` : ''}`); }
