// Domain routing: which knowledge/domains/<d>/MODULE.md (and which deeper file) a task needs, from the task text
// (English, French, Arabic, darja) and the repository's own signals (files and dependencies). Pure, no network.
// Used by route.mjs (CLI) and init.mjs (path-scoped rule stubs). Table: knowledge/domains/routes.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const KIT = path.dirname(fileURLToPath(import.meta.url));

// Where the skill lives: next to this kit (skill layout), in the project manifest (installed copy), or the plugin root.
export function skillDir(root) {
  const cands = [path.join(KIT, '..')];
  try { const m = JSON.parse(fs.readFileSync(path.join(KIT, 'manifest.json'), 'utf8')); if (m.skillDir) cands.push(m.skillDir); } catch {}
  if (root) try { const m = JSON.parse(fs.readFileSync(path.join(root, '.claude', 'ultron', 'manifest.json'), 'utf8')); if (m.skillDir) cands.push(m.skillDir); } catch {}
  if (process.env.CLAUDE_PLUGIN_ROOT) for (const n of ['ccm', 'cx', 'ultron-max']) cands.push(path.join(process.env.CLAUDE_PLUGIN_ROOT, 'skills', n));
  if (process.env.ULTRON_SKILL_DIR) cands.unshift(process.env.ULTRON_SKILL_DIR);
  return cands.find((d) => fs.existsSync(path.join(d, 'knowledge', 'domains', 'routes.json'))) || null;
}

export function loadRoutes(root) {
  const local = path.join(KIT, 'routes.json');
  const sd = skillDir(root);
  const file = fs.existsSync(local) ? local : sd ? path.join(sd, 'knowledge', 'domains', 'routes.json') : null;
  if (!file) return null;
  try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return j && j.domains ? { ...j, file, skill: sd } : null; } catch { return null; }
}

// ---------- text matching (Arabic-aware) ----------
const AR = /[\u0600-\u06FF]/;
export function normalize(s) {
  return String(s || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '') // tashkeel, tatweel
    .replace(/([\u0600-\u06FF])([a-z0-9@])/g, '$1 $2').replace(/([a-z0-9])([\u0600-\u06FF])/g, '$1 $2') // بـremotion -> ب remotion
    .replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
}
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const cache = new Map();
function wordRe(w) {
  if (cache.has(w)) return cache.get(w);
  const n = normalize(w);
  // Arabic words take attached prefixes (و ف ب ل ك + ال); everything else needs a plain word boundary.
  const ar = AR.test(n);
  const pre = ar ? '(?:[وفبلك]?(?:ال)?)?' : '';
  // English single words also match their plural and verb forms (crash -> crashes, crashed, crashing).
  const suf = !ar && /^[a-z]{3,}$/.test(n) ? '(?:s|es|ed|d|ing)?' : '';
  const re = new RegExp(`(?<![\\p{L}\\p{N}_])${pre}${esc(n).replace(/ /g, '[\\s_-]+')}${suf}(?![\\p{L}\\p{N}_])`, 'u');
  cache.set(w, re); return re;
}
// Cheap prefilter: every space-separated piece of a word must occur verbatim in the text before its
// regex is even compiled. With 100 domains (~10k words) this keeps routing near 100 ms instead of seconds.
const pieces = new Map();
const mayHit = (text, w) => {
  let p = pieces.get(w);
  if (!p) { p = normalize(w).split(' ').filter(Boolean); pieces.set(w, p); }
  return p.length > 0 && p.every((x) => text.includes(x));
};
export const hits = (text, words) => (words || []).filter((w) => mayHit(text, w) && wordRe(w).test(text));

// ---------- repository signals ----------
const SKIP = new Set(['node_modules', '.git', '.next', 'dist', 'build', 'out', 'coverage', '.turbo', '.cache', '.ultron', '__pycache__', '.venv', 'venv', 'target', '.gradle', 'Pods', '.dart_tool', '.idea', '.vscode', 'vendor', '.pio', '.svelte-kit', '.output', '.expo']);
export function listFiles(root, { max = 20000, depth = 7 } = {}) {
  const out = [];
  (function rec(d, rel, lvl) {
    if (out.length >= max || lvl > depth) return;
    let ents; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (out.length >= max) return;
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) { if (!SKIP.has(e.name)) { out.push(r + '/'); rec(path.join(d, e.name), r, lvl + 1); } }
      else if (e.isFile()) out.push(r);
    }
  })(root, '', 0);
  return out;
}
export function globRe(g) {
  let s = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*' && g[i + 1] === '*') { if (g[i + 2] === '/') { s += '(?:.*/)?'; i += 2; } else { s += '.*'; i += 1; } }
    else if (c === '*') s += '[^/]*';
    else if (c === '?') s += '[^/]';
    else s += esc(c);
  }
  return new RegExp('^' + s + '$', 'i');
}
export function readDeps(root) {
  const set = new Set();
  const rd = (f) => { try { return fs.readFileSync(path.join(root, f), 'utf8'); } catch { return ''; } };
  try { const p = JSON.parse(rd('package.json') || '{}'); for (const k of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) for (const n of Object.keys(p[k] || {})) set.add(n.toLowerCase()); } catch {}
  for (const f of ['requirements.txt', 'requirements-dev.txt', 'requirements/base.txt', 'requirements/dev.txt']) for (const l of rd(f).split('\n')) { const m = l.trim().match(/^([A-Za-z0-9][A-Za-z0-9._-]*)/); if (m) set.add(m[1].toLowerCase().replace(/_/g, '-')); }
  const py = rd('pyproject.toml'); for (const m of py.matchAll(/["']([A-Za-z0-9][A-Za-z0-9._-]*)\s*(?:\[[^\]]*\])?\s*(?:[<>=!~;].*?)?["']/g)) set.add(m[1].toLowerCase().replace(/_/g, '-'));
  for (const m of py.matchAll(/^\s*([A-Za-z0-9][A-Za-z0-9_-]*)\s*=\s*["{]/gm)) set.add(m[1].toLowerCase().replace(/_/g, '-'));
  const cargo = rd('Cargo.toml'); for (const sec of cargo.split(/^\[/m)) if (/^(workspace\.)?(dev-)?dependencies\]/.test(sec)) for (const m of sec.matchAll(/^\s*([A-Za-z0-9_-]+)\s*=/gm)) set.add(m[1].toLowerCase());
  for (const m of rd('go.mod').matchAll(/^\s*(?:require\s+)?([a-z0-9.-]+\.[a-z]+\/[^\s]+)\s+v/gm)) set.add(m[1].toLowerCase());
  const pub = rd('pubspec.yaml'); if (pub) { set.add('flutter'); for (const m of pub.matchAll(/^ {2}([a-z0-9_]+):/gm)) set.add(m[1]); }
  try { const c = JSON.parse(rd('composer.json') || '{}'); for (const n of Object.keys({ ...(c.require || {}), ...(c['require-dev'] || {}) })) set.add(n.toLowerCase()); } catch {}
  for (const m of rd('Gemfile').matchAll(/^\s*gem\s+["']([^"']+)/gm)) set.add(m[1].toLowerCase());
  for (const f of ['build.gradle', 'build.gradle.kts', 'pom.xml']) for (const m of rd(f).matchAll(/(spring-boot-starter-[a-z-]+|kotlinx?-[a-z-]+)/g)) set.add(m[1]);
  return set;
}
const hasDep = (set, d) => set.has(d) || [...set].some((x) => x.endsWith('/' + d) || x === d.replace(/_/g, '-'));

export function repoSignals(root, routes, { files } = {}) {
  const list = files || listFiles(root);
  const deps = readDeps(root);
  const res = {};
  for (const [id, r] of Object.entries(routes.domains)) {
    const fileHits = [];
    for (const g of r.files || []) {
      const re = globRe(g); const dirOnly = g.endsWith('/**');
      const m = list.find((f) => (dirOnly ? f === g.slice(0, -2) : !f.endsWith('/') && re.test(f)));
      const hit = dirOnly ? g.slice(0, -3) + '/' : m;
      if (m && !fileHits.includes(hit)) fileHits.push(hit);
      if (fileHits.length >= 3) break;
    }
    const depHits = (r.deps || []).filter((d) => hasDep(deps, d.toLowerCase())).slice(0, 3);
    res[id] = { files: fileHits, deps: depHits, score: 2 * fileHits.length + 2 * depHits.length };
  }
  return res;
}

// ---------- routing ----------
// Task words decide; repository signals break ties and fill in only when the text names no domain.
export function route({ text = '', root = null, routes, max = 3, files } = {}) {
  const t = normalize(text);
  const repo = root ? repoSignals(root, routes, { files }) : {};
  const rows = Object.entries(routes.domains).map(([id, r]) => {
    const w = hits(t, r.words);
    const tScore = w.reduce((a, x) => a + (x.includes(' ') ? 4 : 3), 0);
    const rs = repo[id] || { files: [], deps: [], score: 0 };
    const extras = Object.entries(r.extras || {}).map(([f, ws]) => ({ file: f, words: hits(t, ws) })).filter((e) => e.words.length).sort((a, b) => b.words.length - a.words.length).slice(0, 2).map((e) => e.file);
    return { id, words: w, text: tScore, repo: rs, extras, score: tScore ? tScore + Math.min(rs.score, 6) / 2 : 0 };
  });
  let picked = rows.filter((r) => r.text > 0).sort((a, b) => b.score - a.score || b.repo.score - a.repo.score);
  let basis = 'task';
  if (!picked.length) { basis = 'repo'; picked = rows.filter((r) => r.repo.score > 0).map((r) => ({ ...r, score: r.repo.score })).sort((a, b) => b.score - a.score); }
  return { basis, picked: picked.slice(0, max), all: rows };
}

// Tiered reading (9.0): a module whose score is under two thirds of the top one is only a neighbour of the task, so its
// reader gets the two sections that prevent mistakes (Rules, Failure catalog) as line ranges instead of the whole
// 16 KB file, and none of its deeper files. Measured on 78 routed tasks in scripts/token-bench.mjs part 5.
export const SECONDARY_RATIO = 0.67;
export const SECONDARY_SECTIONS = ['Rules', 'Failure catalog'];
export function tierOf(score, top) { return score >= top * SECONDARY_RATIO ? 'primary' : 'secondary'; }
export function moduleSections(file, names = SECONDARY_SECTIONS) {
  let lines; try { lines = fs.readFileSync(file, 'utf8').split('\n'); } catch { return []; }
  const heads = []; lines.forEach((l, i) => { const m = l.match(/^## (.+?)\s*$/); if (m) heads.push({ name: m[1].replace(/\s*\(.*\)$/, ''), line: i + 1 }); });
  return heads.map((h, k) => ({ name: h.name, from: h.line, to: (heads[k + 1]?.line || lines.length + 1) - 1 }))
    .filter((s) => names.includes(s.name))
    .map((s) => ({ ...s, bytes: Buffer.byteLength(lines.slice(s.from - 1, s.to).join('\n')) }));
}
export function modulePath(id, extra) {
  return `knowledge/domains/${id}/${extra || 'MODULE.md'}`;
}
