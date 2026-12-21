#!/usr/bin/env node
// Client JavaScript budget: gzip size of what the browser downloads, compared with a committed baseline.
// Usage: node bundle.mjs [dir] [--update] [--build] [--max-growth 10] [--max-kb 0] [--json]
//   --build        run the project's build script first (otherwise the existing build output is measured)
//   --update       record the current sizes as the baseline (ultron-bundle.json; commit it)
//   --max-growth   FAIL when total gzip JS grows by more than this % versus the baseline (default 10)
//   --max-kb       FAIL when total gzip JS exceeds this many KB (0 = no absolute limit)
// Build outputs: Next (.next/static), Vite/Astro/Svelte (dist), CRA (build/static), Nuxt (.output/public), out/, public/build.
// Config "bundle": { "maxGrowth": 10, "maxKb": 350, "chunkMaxKb": 200 }  (chunkMaxKb: any single chunk above it is a WARN)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { parseArgs, findRoot, readConfig, readPkg, detectPM, pmScript, runAsync, quietEnv, writeLog, ultronDir, relPath, writeState, PASS, FAIL, NOT_RUN, verdict, fmtVerdict } from './_lib.mjs';

const a = parseArgs(process.argv.slice(2), ['update', 'build', 'json']);
const root = path.resolve(a._[0] || findRoot());
const bc = readConfig(root).bundle || {};
const maxGrowth = Number(a['max-growth'] ?? bc.maxGrowth ?? 10);
const maxKb = Number(a['max-kb'] ?? bc.maxKb ?? 0);
const chunkMaxKb = Number(bc.chunkMaxKb ?? 200);
const baseFile = path.join(root, 'ultron-bundle.json');
const say = (s) => { if (!a.json) console.log(s); };
const finish = (v, extra = {}) => {
  writeState(root, { lastBundle: { at: new Date().toISOString(), verdict: v } });
  if (a.json) console.log(JSON.stringify({ verdict: v, ...extra })); else say(`bundle: ${fmtVerdict(v)}${v.detail ? ` · ${v.detail}` : ''}`);
  process.exit(v.state === PASS ? 0 : v.state === FAIL ? 1 : 2);
};

const OUTPUTS = [['.next/static', 'next'], ['.output/public', 'nuxt'], ['build/static', 'cra'], ['dist', 'dist'], ['out', 'export'], ['public/build', 'remix']];
if (a.build) {
  const pkg = readPkg(root);
  if (!pkg || !pkg.scripts || !pkg.scripts.build) finish(verdict(NOT_RUN, 'not_applicable', 'no build script'));
  const { pm } = detectPM(root); const [cmd, args] = pmScript(pm, 'build');
  say(`bundle: building with ${pm} run build ...`);
  const r = await runAsync(cmd, args, { cwd: root, env: quietEnv(), timeoutMs: 15 * 60_000 });
  const log = path.join(ultronDir(root, 'logs'), 'bundle-build.log'); writeLog(log, r.out);
  if (r.code !== 0) finish(verdict(FAIL, null, `build failed (log ${relPath(root, log)})`));
}
const out = OUTPUTS.map(([d, kind]) => ({ dir: path.join(root, d), kind })).find((o) => fs.existsSync(o.dir));
if (!out) finish(verdict(NOT_RUN, 'empty', 'no build output found: build first (gate.mjs, or bundle.mjs --build)'));
const files = [];
(function rec(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) rec(p); else if (/\.m?js$/.test(e.name) && !/\.map$/.test(e.name) && !/(^|[\\/])server[\\/]/.test(path.relative(out.dir, p))) files.push(p); } })(out.dir);
if (!files.length) finish(verdict(NOT_RUN, 'empty', `no client JavaScript in ${relPath(root, out.dir)}`));
const chunks = files.map((f) => { const buf = fs.readFileSync(f); return { file: path.relative(out.dir, f).split(path.sep).join('/'), raw: buf.length, gz: zlib.gzipSync(buf, { level: 9 }).length }; }).sort((x, y) => y.gz - x.gz);
const total = { raw: chunks.reduce((s, c) => s + c.raw, 0), gz: chunks.reduce((s, c) => s + c.gz, 0), files: chunks.length };
const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
say(`bundle · ${out.kind} output ${relPath(root, out.dir)} · ${total.files} JS file(s) · ${kb(total.gz)} gzip (${kb(total.raw)} raw)`);
for (const c of chunks.slice(0, 8)) say(`  ${kb(c.gz).padStart(9)}  ${c.file}`);
// Chunk names carry content hashes; group by name without the hash so baselines compare across builds.
const key = (f) => f.replace(/[-.][a-f0-9]{8,}(?=\.m?js$)/i, '').replace(/[-_][A-Za-z0-9_-]{8,}(?=\.m?js$)/, '');
if (a.update) {
  fs.writeFileSync(baseFile, JSON.stringify({ at: new Date().toISOString(), output: relPath(root, out.dir), total, chunks: Object.fromEntries(chunks.map((c) => [key(c.file), c.gz])) }, null, 1) + '\n');
  finish(verdict(PASS, null, `baseline recorded in ultron-bundle.json (${kb(total.gz)} gzip; commit it)`), { total });
}
const problems = []; const notes = [];
if (maxKb && total.gz > maxKb * 1024) problems.push(`total ${kb(total.gz)} gzip > budget ${maxKb} KB`);
for (const c of chunks) if (c.gz > chunkMaxKb * 1024) notes.push(`chunk ${c.file} is ${kb(c.gz)} gzip (> ${chunkMaxKb} KB): split it or lazy-load`);
let delta = null;
if (fs.existsSync(baseFile)) {
  const base = JSON.parse(fs.readFileSync(baseFile, 'utf8'));
  delta = { before: base.total.gz, after: total.gz, pct: base.total.gz ? +((100 * (total.gz - base.total.gz)) / base.total.gz).toFixed(1) : 0 };
  say(`  vs baseline (${String(base.at).slice(0, 10)}): ${kb(base.total.gz)} -> ${kb(total.gz)} (${delta.pct >= 0 ? '+' : ''}${delta.pct}%)`);
  const grown = Object.entries(Object.fromEntries(chunks.map((c) => [key(c.file), c.gz]))).map(([k, gz]) => [k, gz - (base.chunks[k] || 0)]).filter(([, d]) => d > 5 * 1024).sort((x, y) => y[1] - x[1]);
  for (const [k, d] of grown.slice(0, 5)) say(`  grew +${kb(d)}  ${k}${base.chunks[k] ? '' : ' (new)'}`);
  if (delta.pct > maxGrowth) problems.push(`gzip JS grew ${delta.pct}% (> ${maxGrowth}%): find the new dependency or lazy-load it, or accept it with --update`);
} else notes.push('no baseline yet: record one with --update after a reviewed build');
for (const n of notes) say(`  note: ${n}`);
finish(problems.length ? verdict(FAIL, null, problems.join('; ')) : !delta && !maxKb ? verdict(NOT_RUN, 'empty', 'measured, but no baseline or budget to compare with') : verdict(PASS, null, `${kb(total.gz)} gzip within budget`), { total, delta, top: chunks.slice(0, 10), notes });
