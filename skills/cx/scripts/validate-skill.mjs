#!/usr/bin/env node
// Package integrity validator for this skill (or any skill folder): catches what breaks upload, routing or trust.
// Usage: node scripts/validate-skill.mjs [skillDir] [--json] [--write-checksums]
// Checks: one SKILL.md only; frontmatter keys and limits accepted by claude.ai / the Skills API; body size vs the
// 500-line guidance and the ~5,000-token re-attach budget after compaction; every skill-relative path named in the
// docs exists; versions agree across PACKAGE.json, SKILL.md, kit and docs; subagent frontmatter; JS syntax; JSON;
// no symlinks or secret-looking files; CHECKSUMS.sha256 matches. Exit 0 = PASS, 1 = FAIL.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkProbeFile } from '../kit/_probes.mjs';

const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const root = path.resolve(args.find((a) => !a.startsWith('--')) || path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
const problems = []; const warnings = []; const facts = [];
const fail = (m) => problems.push(m); const warn = (m) => warnings.push(m);
const rel = (p) => path.relative(root, p).split(path.sep).join('/');
const EXCLUDED = new Set(['node_modules', '__pycache__', '.git']);

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (EXCLUDED.has(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isSymbolicLink()) { fail(`symlink in package (uploads and copies break it): ${rel(full)}`); continue; }
    if (e.isDirectory()) { if (!(dir === root && e.name === 'evals')) walk(full, out); } else out.push(full);
  }
  return out;
}
if (!fs.existsSync(path.join(root, 'SKILL.md'))) { console.log(`validate-skill: FAIL — no SKILL.md in ${root}`); process.exit(1); }
const files = walk(root);
const read = (f) => fs.readFileSync(f, 'utf8');

// 1. exactly one SKILL.md
const skills = files.filter((f) => path.basename(f) === 'SKILL.md');
if (skills.length !== 1) fail(`found ${skills.length} SKILL.md files; claude.ai and the Skills API accept exactly one: ${skills.map(rel).join(', ')}`);

// 2. frontmatter (minimal YAML reader for the subset skills use)
const skillText = read(path.join(root, 'SKILL.md'));
const fmMatch = skillText.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
const fm = {};
if (!fmMatch) fail('SKILL.md must start with YAML frontmatter between --- lines');
else {
  const lines = fmMatch[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^([A-Za-z_][\w-]*):(?:\s(.*))?$/);
    if (!m) { if (/^\S/.test(lines[i])) fail(`frontmatter line not understood: "${lines[i].slice(0, 60)}"`); continue; }
    let v = (m[2] || '').trim(); const block = [];
    while (i + 1 < lines.length && /^\s+\S|^\s*$|^-\s/.test(lines[i + 1]) && !/^[A-Za-z_][\w-]*:/.test(lines[i + 1])) block.push(lines[++i]);
    if (/^[>|]-?$/.test(v)) v = block.map((l) => l.trim()).join(v.startsWith('>') ? ' ' : '\n').trim();
    else if (!v && block.length && block.filter((l) => l.trim()).every((l) => /^\s*-\s/.test(l))) v = { list: block.map((l) => l.trim().replace(/^-\s+/, '').replace(/^(["'])(.*)\1$/, '$2')).filter(Boolean) };
    else if (!v && block.length) v = { nested: block.map((l) => l.trim()).filter(Boolean) };
    else v = v.replace(/^(["'])(.*)\1$/, '$2');
    fm[m[1]] = v;
  }
  const ALLOWED = new Set(['name', 'description', 'license', 'allowed-tools', 'metadata', 'compatibility']);
  for (const k of Object.keys(fm)) if (!ALLOWED.has(k)) fail(`frontmatter key "${k}" is rejected on claude.ai/Skills API upload (allowed: ${[...ALLOWED].join(', ')})`);
  const name = typeof fm.name === 'string' ? fm.name : '';
  if (!name) fail('frontmatter "name" is missing');
  else {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) || name.length > 64) fail(`name "${name}" must be kebab-case, at most 64 characters`);
    if (/claude|anthropic/i.test(name)) fail(`name "${name}" must not contain "claude" or "anthropic"`);
    if (path.basename(root) !== name) warn(`folder "${path.basename(root)}" differs from name "${name}" (install the folder as ${name}/)`);
  }
  const desc = typeof fm.description === 'string' ? fm.description : '';
  if (!desc) fail('frontmatter "description" is missing');
  else {
    if (desc.length > 1024) fail(`description is ${desc.length} characters; the upload limit is 1024`);
    if (/[<>]/.test(desc)) fail('description must not contain angle brackets');
    if (!/\b(use (when|whenever|for)|use it)\b/i.test(desc)) warn('description does not say when to use the skill (triggering suffers)');
    facts.push(`description ${desc.length}/1024 chars`);
  }
  if (typeof fm.compatibility === 'string' && fm.compatibility.length > 500) fail('compatibility is longer than 500 characters');
  const tools = fm['allowed-tools'];
  if (tools && typeof tools === 'object' && tools.list) {
    facts.push(`allowed-tools: ${tools.list.length} entries`);
    for (const t of tools.list) {
      const m = t.match(/\$\{CLAUDE_SKILL_DIR\}\/([\w./-]+\.mjs)/);
      if (m && !fs.existsSync(path.join(root, m[1]))) fail(`allowed-tools names a missing script: ${m[1]}`);
    }
  }
}

// 3. body budget
const body = fmMatch ? skillText.slice(fmMatch[0].length) : skillText;
const bodyLines = body.split('\n').length; const estTokens = Math.round(Buffer.byteLength(body) / 3.6);
facts.push(`SKILL.md body ${bodyLines} lines, ~${estTokens} tokens (estimate)`);
if (bodyLines > 500) fail(`SKILL.md body has ${bodyLines} lines; keep it under 500`);
if (estTokens > 5000) warn(`SKILL.md body is ~${estTokens} tokens; after compaction only the first ~5,000 tokens are re-attached`);

// 4. skill-relative paths named in docs must exist
const TOP = ['modes', 'kit', 'scripts', 'knowledge', 'templates', 'agents', 'design', 'tests'];
const DESIGN_TOP = ['playbooks', 'references', 'testing'];
const docFiles = files.filter((f) => /\.md$/.test(f) && !/CHANGELOG\.md$/.test(f));
let checkedRefs = 0;
for (const f of docFiles) {
  const text = read(f);
  for (const m of text.matchAll(/`(?:\$\{CLAUDE_SKILL_DIR\}\/|node "\$\{CLAUDE_SKILL_DIR\}\/)?((?:\.\.\/)?[A-Za-z_][\w.-]*\/[\w./{},*<>|-]*?\.(?:md|mjs|json|html))[`"\s]/g)) {
    let p = m[1];
    if (/[{}*<>|]/.test(p)) continue; // patterns and placeholders
    const first = p.replace(/^\.\.\//, '').split('/')[0];
    const inDesign = rel(f).startsWith('design/');
    if (!TOP.includes(first) && !(inDesign && DESIGN_TOP.includes(first)) && !p.startsWith('../')) continue;
    checkedRefs++;
    const cands = [path.join(root, p), path.join(path.dirname(f), p), path.join(root, 'design', p)];
    if (!cands.some((c) => fs.existsSync(c))) fail(`${rel(f)} names a missing file: ${p}`);
  }
}
facts.push(`${checkedRefs} skill-relative references resolved`);

// 5. versions agree
let pkgVersion = null;
try { pkgVersion = JSON.parse(read(path.join(root, 'PACKAGE.json'))).version; } catch { warn('PACKAGE.json missing or invalid (no version source of truth)'); }
if (pkgVersion) {
  facts.push(`version ${pkgVersion}`);
  const metaV = fm.metadata && fm.metadata.nested ? (fm.metadata.nested.find((l) => /^version:/.test(l)) || '').replace(/^version:\s*/, '').replace(/^["']|["']$/g, '') : null;
  if (metaV && metaV !== pkgVersion) fail(`SKILL.md metadata version ${metaV} != PACKAGE.json ${pkgVersion}`);
  const lib = path.join(root, 'kit', '_lib.mjs');
  if (fs.existsSync(lib)) { const kv = (read(lib).match(/KIT_VERSION = '([^']+)'/) || [])[1]; if (kv !== pkgVersion) fail(`kit KIT_VERSION ${kv} != PACKAGE.json ${pkgVersion}`); }
  const ch = path.join(root, 'CHANGELOG.md');
  if (fs.existsSync(ch)) { const top = (read(ch).match(/^## \[?v?(\d+\.\d+\.\d+)/m) || [])[1]; if (top !== pkgVersion) fail(`latest CHANGELOG entry ${top} != PACKAGE.json ${pkgVersion}`); }
  for (const doc of ['README.md', 'VALIDATION.md', 'design/README.md']) {
    const f = path.join(root, doc);
    if (fs.existsSync(f) && !read(f).split('\n').slice(0, 3).join('\n').includes(pkgVersion)) fail(`${doc} title does not carry version ${pkgVersion}`);
  }
}

// 6. subagent definitions
const MODELS = new Set(['haiku', 'sonnet', 'opus', 'fable', 'inherit']);
for (const f of files.filter((x) => rel(x).startsWith('agents/') && x.endsWith('.md'))) {
  const t = read(f); const head = (t.match(/^---\r?\n([\s\S]*?)\r?\n---/) || [])[1];
  if (!head) { fail(`${rel(f)}: missing frontmatter`); continue; }
  const get = (k) => ((head.match(new RegExp(`^${k}:\\s*(.*)$`, 'm')) || [])[1] || '').trim();
  if (get('name') !== path.basename(f, '.md')) fail(`${rel(f)}: name "${get('name')}" must match the file name`);
  if (!get('description')) fail(`${rel(f)}: description missing`);
  if (get('model') && !MODELS.has(get('model')) && !/^claude-[a-z0-9-]+$/.test(get('model'))) fail(`${rel(f)}: unknown model "${get('model')}"`);
  if (/Write|Edit/.test(get('tools'))) warn(`${rel(f)}: can edit files; confirm that is intended`);
}

// 7. JS syntax, JSON, secrets, size
for (const f of files) {
  const r = rel(f);
  if (f.endsWith('.mjs') || f.endsWith('.js')) { const c = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' }); if (c.status !== 0) fail(`syntax error: ${r}: ${(c.stderr || '').trim().split('\n').slice(0, 3).join(' ')}`); }
  if (f.endsWith('.json')) { try { JSON.parse(read(f)); } catch (e) { fail(`invalid JSON: ${r}: ${e.message}`); } }
  if (/(^|\/)\.env(\.|$)|\.pem$|id_rsa|\.p12$|\.key$/.test(r)) fail(`secret-looking file in package: ${r}`);
  const size = fs.statSync(f).size; if (size > 2 * 1024 * 1024) warn(`large file (${(size / 1048576).toFixed(1)} MB): ${r}`);
  if (/\.(md|mjs|json)$/.test(f)) { const t = read(f); if (/\b(sk-ant-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{30,}|-----BEGIN (RSA |EC )?PRIVATE KEY-----)/.test(t) && !/tests?\//.test(r) && !/_secrets\.mjs$|redteam\.mjs$|selftest\.mjs$/.test(r)) fail(`secret-like value in ${r}`); }
}

// 8. domain modules: the shape every routed module promises, its size budget, sources, and the router's targets
const domRoot = path.join(root, 'knowledge', 'domains');
if (fs.existsSync(domRoot)) {
  const HEADS = ['Inspect first', 'Defaults', 'Rules', 'Patterns', 'Failure catalog', 'Security', 'Performance', 'Verify', 'Review checklist', 'Go deeper', 'Sources'];
  const ids = fs.readdirSync(domRoot, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
  let routes = null;
  try { routes = JSON.parse(read(path.join(domRoot, 'routes.json'))); } catch { fail('knowledge/domains/routes.json missing or invalid'); }
  const routeIds = routes ? Object.keys(routes.domains || routes).filter((k) => !k.startsWith('_')) : [];
  let deep = 0, probeCount = 0;
  for (const id of ids) {
    const mod = path.join(domRoot, id, 'MODULE.md');
    if (!fs.existsSync(mod)) { fail(`domain ${id}: MODULE.md missing`); continue; }
    const t = read(mod);
    const heads = [...t.matchAll(/^## (.+?)\s*$/gm)].map((m) => m[1].replace(/^\d+\.\s*/, ''));
    const missing = HEADS.filter((h) => !heads.some((x) => x.toLowerCase().startsWith(h.toLowerCase())));
    if (missing.length) fail(`domain ${id}: MODULE.md lacks sections: ${missing.join(', ')}`);
    if (Buffer.byteLength(t) > 16000) fail(`domain ${id}: MODULE.md is ${Buffer.byteLength(t)} bytes (budget 16000; move depth to a deeper file)`);
    if (!/^> Load when:/m.test(t)) fail(`domain ${id}: MODULE.md lacks the "> Load when:" line the index is built from`);
    const src = t.split(/^## Sources\s*$/m)[1] || '';
    if ((src.match(/https?:\/\/\S+/g) || []).length < 2) fail(`domain ${id}: fewer than 2 source links`);
    for (const m of t.matchAll(/`([\w-]+\.md)`/g)) if (m[1] !== 'MODULE.md' && !fs.existsSync(path.join(domRoot, id, m[1])) && /Go deeper/.test(t.slice(Math.max(0, m.index - 2000), m.index))) fail(`domain ${id}: Go deeper names a missing file ${m[1]}`);
    const pf = path.join(domRoot, id, 'probes.json');
    if (!fs.existsSync(pf)) fail(`domain ${id}: probes.json missing (each domain ships its failure catalog as detectors)`);
    else { let po = null; try { po = JSON.parse(read(pf)); } catch (e) { fail(`domain ${id}: probes.json invalid JSON (${e.message})`); }
      if (po) { probeCount += (po.probes || []).length; for (const e of checkProbeFile(po, id)) fail(`domain ${id}: probes.json ${e}`); if ((po.probes || []).length < 5) fail(`domain ${id}: fewer than 5 probes`); } }
    for (const f of fs.readdirSync(path.join(domRoot, id))) if (f !== 'MODULE.md' && f.endsWith('.md')) { deep++; const d = read(path.join(domRoot, id, f)); if (Buffer.byteLength(d) > 16000) warn(`domain ${id}/${f} is ${Buffer.byteLength(d)} bytes`); }
    if (routes && !routeIds.includes(id)) fail(`domain ${id}: no entry in routes.json (route.mjs cannot pick it)`);
  }
  for (const id of routeIds) if (!ids.includes(id)) fail(`routes.json names a domain with no folder: ${id}`);
  if (routes) for (const id of routeIds) for (const x of Object.keys((routes.domains || routes)[id].extras || {})) if (!fs.existsSync(path.join(domRoot, id, x))) fail(`routes.json ${id}.extras names a missing file: ${x}`);
  const idx = path.join(domRoot, 'INDEX.md');
  if (!fs.existsSync(idx)) fail('knowledge/domains/INDEX.md missing'); else for (const id of ids) if (!read(idx).includes(`${id}/`)) fail(`INDEX.md does not list domain ${id}`);
  facts.push(`${ids.length} domain modules checked (+${deep} deeper files, ${probeCount} probes self-tested)`);
}

// 9. checksums
const sumsFile = path.join(root, 'CHECKSUMS.sha256');
const listed = files.filter((f) => f !== sumsFile).map(rel).sort();
const digest = (r) => crypto.createHash('sha256').update(fs.readFileSync(path.join(root, r))).digest('hex');
if (flag('--write-checksums')) { fs.writeFileSync(sumsFile, listed.map((r) => `${digest(r)}  ${r}`).join('\n') + '\n'); facts.push(`wrote CHECKSUMS.sha256 (${listed.length} files)`); }
else if (fs.existsSync(sumsFile)) {
  const entries = read(sumsFile).trim().split('\n').filter(Boolean).map((l) => { const m = l.match(/^([a-f0-9]{64})\s+\*?(.+)$/); return m ? { h: m[1], p: m[2].replace(/^\.\//, '') } : null; }).filter(Boolean);
  const map = new Map(entries.map((e) => [e.p, e.h]));
  let bad = 0;
  for (const r of listed) { if (!map.has(r)) { bad++; if (bad <= 5) fail(`CHECKSUMS.sha256 does not list ${r}`); } else if (map.get(r) !== digest(r)) { bad++; if (bad <= 5) fail(`checksum mismatch: ${r}`); } }
  for (const p of map.keys()) if (!listed.includes(p)) { bad++; if (bad <= 5) fail(`CHECKSUMS.sha256 lists a missing file: ${p}`); }
  if (bad > 5) fail(`... ${bad - 5} more checksum problems (regenerate with --write-checksums after a reviewed change)`);
  if (!bad) facts.push(`checksums verified (${listed.length} files)`);
} else warn('no CHECKSUMS.sha256 (run with --write-checksums)');

const state = problems.length ? 'FAIL' : 'PASS';
if (flag('--json')) console.log(JSON.stringify({ state, root, facts, problems, warnings }, null, 1));
else {
  console.log(`validate-skill: ${state} · ${path.basename(root)} · ${files.length} files`);
  for (const f of facts) console.log(`  · ${f}`);
  for (const w of warnings) console.log(`  WARN ${w}`);
  for (const p of problems) console.log(`  FAIL ${p}`);
}
process.exit(problems.length ? 1 : 0);
