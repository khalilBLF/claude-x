#!/usr/bin/env node
// One-screen project status: what this is, where the build stands, what is next. Used by the SessionStart hook.
// Usage: node status.mjs [dir]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findRoot, readPkg, readJsonc, readState, readText, gitShort, fmtVerdict, KIT_VERSION } from './_lib.mjs';
import { loadFeatures, featureStatus } from './_features.mjs';

const root = path.resolve(process.argv[2] || findRoot());
const ago = (iso) => { if (!iso) return '?'; const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 60 ? `${m}m ago` : m < 2880 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`; };
const out = [];
const SELF = path.dirname(fileURLToPath(import.meta.url));
const projectKit = fs.existsSync(path.join(root, '.claude', 'ultron', 'gate.mjs'));
const kitRel = projectKit ? '.claude/ultron' : (() => { const r = path.relative(root, SELF).split(path.sep).join('/'); return r && !r.startsWith('..') ? r : `"${SELF}"`; })();
const pkg = readPkg(root);
const inst = (n) => (readJsonc(path.join(root, 'node_modules', n, 'package.json')) || {}).version;
const keys = ['next', 'react', 'expo', 'vite', 'express', 'hono', 'fastify', 'prisma', 'drizzle-orm', 'tailwindcss', 'zod'].filter((k) => pkg && ((pkg.dependencies || {})[k] || (pkg.devDependencies || {})[k]));
const pyproj = readText(path.join(root, 'pyproject.toml')) + readText(path.join(root, 'requirements.txt'));
const py = ['fastapi', 'django', 'flask', 'sqlalchemy', 'aiogram', 'python-telegram-bot'].filter((k) => new RegExp(`\\b${k}\\b`, 'i').test(pyproj));
out.push(`ULTRON · ${(pkg && pkg.name) || path.basename(root)} · ${[...keys.map((k) => `${k} ${inst(k) || '?'}`), ...py].join(', ') || 'stack unknown'}`);

const L = loadFeatures(root);
if (L.ok) {
  const st = featureStatus(root, L.list); const n = (k) => [...st.values()].filter((x) => x.status === k).length;
  const next = [...L.list].sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99)).find((f) => st.get(f.id).status !== 'verified');
  out.push(`Features ${n('verified')}/${L.list.length} verified${['regressed', 'stale', 'unverified'].map((k) => n(k) ? ` · ${n(k)} ${k.toUpperCase()}` : '').join('')}${next ? ` · next: ${next.id} ${String(next.title || next.description || '').slice(0, 60)}` : ' · all verified: VERIFY then DELIVER'}`);
  const fresh = [...st].filter(([, x]) => x.status === 'unverified' && /^no local evidence/.test(x.why || '')).map(([fid]) => fid);
  if (fresh.length) out.push(`  UNVERIFIED ${fresh.join(', ')}: no evidence on this machine (fresh clone or new sandbox). Re-prove them: node ${kitRel}/feat.mjs verify --passed${process.env.ULTRON_LEDGER_KEY ? '' : ' (to carry evidence across machines, set the ULTRON_LEDGER_KEY secret: knowledge/cloud.md)'}`);
  for (const [fid, x] of st) if (['unverified', 'regressed'].includes(x.status) && !fresh.includes(fid)) out.push(`  ${x.status.toUpperCase()} ${fid}: ${x.why}`);
} else out.push(L.error === 'no features.json' ? 'Features: no features.json yet (new project: PLAN first; existing project: ADOPT, see the skill)' : `Features: ${L.error}`);

const st = readState(root);
const bits = [];
if (st.lastGate) bits.push(`gate ${st.lastGate.verdict ? fmtVerdict(st.lastGate.verdict) : st.lastGate.ok ? 'PASS' : 'FAIL'}${st.lastGate.fast ? ' (fast)' : ''} ${ago(st.lastGate.at)}${st.lastGate.fp && st.lastGate.fp !== null ? '' : ''}`);
if (st.lastSmoke) bits.push(`smoke ${st.lastSmoke.state || (st.lastSmoke.ok ? 'PASS' : 'FAIL')} ${ago(st.lastSmoke.at)}`);
if (st.lastFlow) bits.push(`flow ${st.lastFlow.state || (st.lastFlow.fail ? 'FAIL' : 'PASS')} [${(st.lastFlow.ids || []).slice(0, 4).join(',')}] ${ago(st.lastFlow.at)}`);
for (const [k, n] of [['lastDbcheck', 'dbcheck'], ['lastApi', 'api'], ['lastBundle', 'bundle'], ['lastPreview', 'preview']]) if (st[k]) bits.push(`${n} ${fmtVerdict(st[k].verdict)} ${ago(st[k].at)}`);
if (st.lastVisual) bits.push(`visual ${fmtVerdict(st.lastVisual.verdict)} ${ago(st.lastVisual.at)}`);
if (st.lastLoad) bits.push(`load ${fmtVerdict(st.lastLoad.verdict)} ${ago(st.lastLoad.at)}`);
if (st.lastDone) bits.push(`last done ${st.lastDone.id} ${ago(st.lastDone.at)}`);
if (bits.length) out.push('Checks: ' + bits.join(' · '));

if (fs.existsSync(path.join(root, '.git'))) {
  const branch = gitShort(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const dirty = gitShort(root, ['status', '--porcelain']).split('\n').filter((l) => l && !/\.ultron\//.test(l)).length;
  const last = gitShort(root, ['log', '-1', '--format=%s · %cr']);
  out.push(`Git: ${branch || 'no commits yet'} · ${dirty} uncommitted file(s)${last ? ` · last: ${last.slice(0, 90)}` : ''}`);
}
const prog = readText(path.join(root, 'PROGRESS.md')).replace(/<!--[\s\S]*?-->/g, '').split('\n').filter((l) => /^\s*[-*]\s|^##\s/.test(l));
if (prog.length) out.push('Progress (latest): ' + prog.slice(-3).map((l) => l.replace(/^\s*[-*#]+\s*/, '').slice(0, 110)).join(' | '));
const hand = readText(path.join(root, 'HANDOFF.md'));
if (hand) out.push('HANDOFF.md exists: read it first, then delete it once picked up.');
const kit = fs.existsSync(path.join(root, '.claude', 'ultron', 'gate.mjs')) ? '.claude/ultron' : null;
const man = readJsonc(path.join(root, '.claude', 'ultron', 'manifest.json'));
const instV = man ? man.version : kit ? '4.x' : null;
if (instV && instV !== KIT_VERSION && path.resolve(SELF) !== path.resolve(root, '.claude', 'ultron')) out.push(`Kit: project has ultron ${instV}, skill has ${KIT_VERSION}: run init.mjs --update`);
out.push(kit
  ? `Tools: node ${kit}/<gate|smoke|flow|feat|q|preflight|map|stack|status|doctor|visual|load|pr|dbcheck|api|bundle|rtl|preview|tokens>.mjs · next feature: node ${kit}/feat.mjs next`
  : `Tools: ultron kit not installed in this project (init with the skill's scripts/init.mjs); meanwhile: node ${kitRel}/<tool>.mjs`);
console.log(out.join('\n'));
