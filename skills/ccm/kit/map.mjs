#!/usr/bin/env node
// Project map for zero model tokens: files, exports, who imports them, orphans, routes, data models, env vars.
// Usage: node map.mjs [dir]      Writes PROJECT_MAP.md. Everything under "## Notes" is kept across runs.
// Read it with grep (e.g. grep "cart" PROJECT_MAP.md), not whole.
import fs from 'node:fs';
import path from 'node:path';
import { walk, readJsonc, findCodeRoutes, findRoot } from './_lib.mjs';

const root = path.resolve(process.argv[2] || findRoot());
const EXT = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte', '.py'];
const ENTRY = /(^|\/)(__init__\.py|main\.py|app\.py|manage\.py|conftest\.py|wsgi\.py|asgi\.py|settings\.py|test_[^/]+\.py|[^/]+_test\.py)$|(^|\/)(page|layout|route|template|default|loading|error|global-error|not-found|forbidden|unauthorized|proxy|middleware|instrumentation(-client)?|opengraph-image|twitter-image|icon|apple-icon|sitemap|robots|manifest|index|main|app|server|_app|_document)\.[a-z]+$|\.(test|spec|config|setup)\.|(^|\/)(vite|next|tailwind|postcss|eslint|prisma|drizzle|vitest|playwright|jest)\.|\.d\.ts$|^(scripts|prisma|tests?|e2e|__tests__)\//;

const files = [];
walk(root, (p, rel) => { if (EXT.includes(path.extname(p))) files.push(rel); });
const set = new Set(files);

// Aliases from tsconfig/jsconfig "paths" (e.g. "@/*": ["./src/*"]).
const aliases = [];
for (const f of ['tsconfig.json', 'jsconfig.json']) {
  const j = readJsonc(path.join(root, f)); const p = j && j.compilerOptions && j.compilerOptions.paths;
  if (!p) continue;
  const baseUrl = (j.compilerOptions.baseUrl || '.').replace(/^\.\/?/, '');
  for (const [k, v] of Object.entries(p)) aliases.push([k.replace(/\*$/, ''), path.posix.join(baseUrl, String(v[0]).replace(/^\.\//, '').replace(/\*$/, ''))]);
}
if (!aliases.length) aliases.push(['@/', 'src/'], ['~/', 'src/']);

function resolvePy(fromRel, spec) {
  let base;
  if (spec.startsWith('.')) { const dots = spec.match(/^\.+/)[0].length; let d = path.posix.dirname(fromRel); for (let i = 1; i < dots; i++) d = path.posix.dirname(d); base = path.posix.join(d, spec.slice(dots).replace(/\./g, '/')); }
  else base = spec.replace(/\./g, '/');
  for (const pre of ['', 'src/', 'app/']) for (const c of [pre + base + '.py', pre + base + '/__init__.py']) if (set.has(path.posix.normalize(c))) return path.posix.normalize(c);
  return null;
}
function resolve(fromRel, spec) {
  if (fromRel.endsWith('.py')) return resolvePy(fromRel, spec);
  let base = null;
  if (spec.startsWith('.')) base = path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), spec));
  else for (const [pre, to] of aliases) if (spec.startsWith(pre)) { base = path.posix.normalize(to + '/' + spec.slice(pre.length)); break; }
  if (!base) return null;
  base = base.replace(/\.(js|mjs|cjs)$/, (m) => m); // keep; TS projects may import ./x.js meaning ./x.ts
  const noJs = base.replace(/\.(js|jsx|mjs|cjs)$/, '');
  for (const b of [base, noJs]) for (const c of [b, ...EXT.map((e) => b + e), ...EXT.map((e) => b + '/index' + e)]) if (set.has(c)) return c;
  return null;
}

const IMP = /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)|import\(\s*['"]([^'"]+)['"]\s*\)/g;
const EXP = /export\s+(?:default\s+)?(?:async\s+)?(?:function\*?|class|const|let|var|type|interface|enum)\s+([A-Za-z0-9_$]+)|export\s+default\b|export\s*\{([^}]+)\}/g;
const ENV = /process\.env\.([A-Z][A-Z0-9_]+)|process\.env\[['"]([A-Z][A-Z0-9_]+)['"]\]|import\.meta\.env\.([A-Z][A-Z0-9_]+)/g;
const info = new Map(); const usedBy = new Map(); const envs = new Map();
for (const f of files) {
  let txt = ''; try { txt = fs.readFileSync(path.join(root, f), 'utf8'); } catch { continue; }
  const exps = []; let m;
  if (f.endsWith('.py')) {
    for (const x of txt.matchAll(/^(?:async\s+)?(?:def|class)\s+([A-Za-z_]\w*)|^([A-Z][A-Z0-9_]+)\s*=/gm)) if (!(x[1] || x[2]).startsWith('_')) exps.push(x[1] || x[2]);
    for (const x of txt.matchAll(/^\s*from\s+(\.*[\w.]*)\s+import\s+([\w, ()*]+)|^\s*import\s+([\w.]+)/gm)) {
      const specs = x[3] ? [x[3]] : x[1].replace(/\.$/, '') && !/^\.+$/.test(x[1]) ? [x[1]] : x[2].split(',').map((n) => x[1] + n.replace(/[()\s]/g, ''));
      for (const sp of specs) { const r = resolvePy(f, sp); if (r && r !== f) { if (!usedBy.has(r)) usedBy.set(r, new Set()); usedBy.get(r).add(f); } }
    }
  }
  while (!f.endsWith('.py') && (m = EXP.exec(txt))) {
    if (m[2]) exps.push(...m[2].split(',').map((s) => s.trim().split(/\s+as\s+/).pop()).filter(Boolean));
    else exps.push(m[1] || 'default');
  }
  const client = /^\s*['"]use client['"]/.test(txt);
  info.set(f, { lines: txt.split('\n').length, exps: [...new Set(exps)], client });
  while (!f.endsWith('.py') && (m = IMP.exec(txt))) {
    const r = resolve(f, m[1] || m[2] || m[3] || m[4]);
    if (r && r !== f) { if (!usedBy.has(r)) usedBy.set(r, new Set()); usedBy.get(r).add(f); }
  }
  for (const x of txt.matchAll(/os\.(?:environ\.get|getenv)\(\s*['"]([A-Z][A-Z0-9_]+)|os\.environ\[['"]([A-Z][A-Z0-9_]+)/g)) { const k = x[1] || x[2]; if (!envs.has(k)) envs.set(k, new Set()); envs.get(k).add(f); }
  while ((m = ENV.exec(txt))) { const k = m[1] || m[2] || m[3]; if (k !== 'NODE_ENV') { if (!envs.has(k)) envs.set(k, new Set()); envs.get(k).add(f); } }
}

const short = (arr, n = 4) => (arr.length ? arr.slice(0, n).join(', ') + (arr.length > n ? ` +${arr.length - n}` : '') : '-');
const rows = []; const orphans = [];
for (const f of [...info.keys()].sort()) {
  const i = info.get(f); const by = [...(usedBy.get(f) || [])].sort();
  const orphan = by.length === 0 && !ENTRY.test(f);
  if (orphan) orphans.push(f);
  rows.push(`| ${f}${i.client ? ' (client)' : ''} | ${i.lines} | ${short(i.exps)} | ${short(by)}${orphan ? ' ORPHAN?' : ''} |`);
}
let table;
if (rows.length > 150) {
  const g = new Map();
  for (const f of info.keys()) { const k = f.split('/').slice(0, 3).join('/'); g.set(k, (g.get(k) || 0) + 1); }
  table = '| Folder | Files |\n|---|---|\n' + [...g].sort().map(([k, n]) => `| ${k} | ${n} |`).join('\n');
} else table = '| File | Lines | Exports | Imported by |\n|---|---|---|---|\n' + rows.join('\n');

// Routes (Next.js app router) with HTTP methods for route handlers.
const routes = [];
for (const d of ['src/app', 'app']) {
  if (!fs.existsSync(path.join(root, d))) continue;
  for (const f of files.filter((x) => x.startsWith(d + '/') && /\/(page|route)\.[jt]sx?$|^[^/]+\/(page|route)\.[jt]sx?$/.test(x))) {
    const segs = path.posix.dirname(f.slice(d.length + 1)).split('/').filter((s) => s && s !== '.' && !(s.startsWith('(') && s.endsWith(')')));
    const url = '/' + segs.join('/');
    if (/\/route\./.test(f)) {
      const txt = fs.readFileSync(path.join(root, f), 'utf8');
      const methods = [...txt.matchAll(/export\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g)].map((x) => x[1]);
      routes.push(`- ${url} [${methods.join(',') || '?'}] ${f}`);
    } else routes.push(`- ${url} page ${f}`);
  }
  break;
}
if (!routes.length) for (const r of findCodeRoutes(root, files)) routes.push(`- ${r.path} [${r.method}] ${r.file}`);
// Data models (Prisma schema or SQL create table).
const models = [];
const prismaDir = path.join(root, 'prisma');
if (fs.existsSync(prismaDir)) for (const f of fs.readdirSync(prismaDir).filter((x) => x.endsWith('.prisma'))) {
  const t = fs.readFileSync(path.join(prismaDir, f), 'utf8');
  for (const m of t.matchAll(/model\s+(\w+)\s*\{([^}]*)\}/g)) {
    const fields = m[2].split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('//') && !l.startsWith('@@')).map((l) => l.split(/\s+/)[0]);
    models.push(`- ${m[1]}: ${short(fields, 8)}`);
  }
}
for (const f of files) {
  if (models.length > 40) break;
  const t = fs.readFileSync(path.join(root, f), 'utf8');
  for (const m of t.matchAll(/create table(?: if not exists)?\s+["`]?(\w+)/gi)) models.push(`- ${m[1]} (SQL in ${f})`);
  for (const m of t.matchAll(/(?:sqliteTable|pgTable|mysqlTable)\(\s*['"](\w+)['"]/g)) models.push(`- ${m[1]} (drizzle in ${f})`);
  for (const m of t.matchAll(/^class\s+(\w+)\((?:[^)]*\b(?:Base|DeclarativeBase|models\.Model)\b|[^)]*table\s*=\s*True)[^)]*\)/gm)) models.push(`- ${m[1]} (${/models\.Model/.test(m[0]) ? 'django' : 'sqlalchemy/sqlmodel'} in ${f})`);
}
const envList = [...envs].sort().map(([k, v]) => `- ${k}: ${short([...v].sort(), 3)}`);

const date = new Date().toISOString().slice(0, 10);
const auto = [
  '<!-- AUTO: generated by Claude Code Max map.mjs; edit only under "## Notes" -->',
  '# PROJECT MAP',
  `Generated ${date}: ${info.size} files, ${orphans.length} possible orphans, ${routes.length} routes, ${models.length} models, ${envs.size} env vars.`,
  '', table, '',
  '## Routes', routes.length ? routes.join('\n') : '- (none found)', '',
  '## Data models', models.length ? [...new Set(models)].join('\n') : '- (none found)', '',
  '## Env vars read by code', envList.length ? envList.join('\n') : '- (none)', '',
  '<!-- /AUTO -->',
].join('\n');
const outFile = path.join(root, 'PROJECT_MAP.md');
let notes = '\n## Notes\n- Paid APIs (provider, file, limits):\n- Known issues:\n- Decisions that shaped the structure (DECISIONS.md ids):\n';
if (fs.existsSync(outFile)) { const old = fs.readFileSync(outFile, 'utf8'); const i = old.indexOf('\n## Notes'); if (i >= 0) notes = old.slice(i); }
fs.writeFileSync(outFile, auto + '\n' + notes);
console.log(`map: PROJECT_MAP.md ${info.size} files, ${routes.length} routes, ${models.length} models, ${envs.size} env vars, ${orphans.length} possible orphans${orphans.length ? ': ' + short(orphans, 5) : ''}`);
