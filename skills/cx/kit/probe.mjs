#!/usr/bin/env node
// Domain probes: scan the project with the detectors of the domains it uses and print short, located leads
// (file:line, what usually goes wrong there, the fix). Cheap enough to run before reading code: it points Claude at the
// few lines worth reading instead of whole files. Leads are for review, not verdicts; --strict fails on high ones.
// Usage: node probe.mjs [dir] [--task "..."] [--domain a,b | --all] [--changed] [--min medium] [--max 40] [--strict] [--json]
//        node probe.mjs --selftest [--domain a,b]     every probe fires on its bad example and stays silent on its good one
//        node probe.mjs --list [--domain a]           probe ids per domain
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, findRoot, walk, runSync } from './_lib.mjs';
import { loadRoutes, route, skillDir } from './_domains.mjs';
import { checkProbeFile, loadProbes, SEVERITIES, stressText, guarded } from './_probes.mjs';

const a = parseArgs(process.argv.slice(2), ['json', 'all', 'changed', 'strict', 'selftest', 'list']);
const root = path.resolve(a._[0] || findRoot());
const routes = loadRoutes(root);
const skill = (routes && routes.skill) || skillDir(root);
const out = (s) => { if (!a.json) console.log(s); };
if (!routes || !skill) {
  const msg = 'domain knowledge not reachable (set ULTRON_SKILL_DIR or reinstall with init.mjs --update)';
  if (a.json) console.log(JSON.stringify({ verdict: { state: 'NOT_RUN', reason: 'no_routes' }, note: msg })); else console.log(`probe: NOT_RUN(no_routes) · ${msg}`);
  process.exit(2);
}
const allIds = Object.keys(routes.domains);
const asked = a.domain ? String(a.domain).split(',').map((s) => s.trim()).filter(Boolean) : null;
const unknown = (asked || []).filter((d) => !allIds.includes(d));
if (unknown.length) { console.log(`probe: unknown domain(s) ${unknown.join(', ')} · known: ${allIds.join(', ')}`); process.exit(2); }

if (a.selftest) {
  const ids = asked || allIds; let n = 0; const errs = [];
  for (const id of ids) {
    const f = path.join(skill, 'knowledge', 'domains', id, 'probes.json');
    if (!fs.existsSync(f)) { errs.push(`${id}: probes.json missing`); continue; }
    let o; try { o = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { errs.push(`${id}: invalid JSON (${e.message})`); continue; }
    n += (o.probes || []).length;
    for (const e of checkProbeFile(o, id)) errs.push(`${id}: ${e}`);
  }
  // Speed: every probe runs on a stress text in a guarded worker; a probe that backtracks is stopped and reported.
  const mine = loadProbes(skill, ids);
  const sp = await guarded({ mode: 'speed', probes: mine, stress: stressText(loadProbes(skill, allIds)), budgetMs: 2000 });
  for (const s of sp.slow) errs.push(`${s.probe.domain}: probe ${s.probe.id}: stopped after 2 s on the stress text (catastrophic backtracking; remove ambiguous repetition)`);
  for (const [i, ms] of sp.times) if (ms > 300) errs.push(`${mine[i].domain}: probe ${mine[i].id}: ${Math.round(ms)} ms on the stress text (budget 300 ms)`);
  const state = errs.length ? 'FAIL' : 'PASS';
  if (a.json) console.log(JSON.stringify({ verdict: { state }, domains: ids.length, probes: n, errors: errs }));
  else { console.log(`probe selftest: ${state} · ${ids.length} domains · ${n} probes${errs.length ? ` · ${errs.length} problem(s)` : ''}`); for (const e of errs.slice(0, 60)) console.log('  - ' + e); }
  process.exit(errs.length ? 1 : 0);
}

if (a.list) {
  for (const id of asked || allIds) {
    const ps = loadProbes(skill, [id]);
    out(`${id} (${ps.length}): ${ps.map((p) => p.id).join(', ')}`);
  }
  process.exit(0);
}

// Which domains: asked, all, or routed from the task text and the repository (up to 6).
let ids = asked || (a.all ? allIds : null), basis = asked ? 'asked' : a.all ? 'all' : '';
if (!ids) {
  const r = route({ text: a.task || '', root, routes, max: 6 });
  ids = r.picked.map((p) => p.id); basis = r.basis;
  if (!ids.length) { ids = allIds; basis = 'all (no signal)'; }
}
const probes = loadProbes(skill, ids);
const minRank = SEVERITIES.indexOf(a.min || 'low');
const active = probes.filter((p) => SEVERITIES.indexOf(p.severity) <= (minRank < 0 ? 2 : minRank));

// Which files: changed ones (git diff + untracked) or the whole tree.
let files = null;
if (a.changed) {
  const d = runSync('git', ['-c', 'core.quotePath=false', 'diff', '--name-only', '--relative', 'HEAD'], { cwd: root }); // --relative: paths from root, also in a monorepo package
  const u = runSync('git', ['-c', 'core.quotePath=false', 'ls-files', '--others', '--exclude-standard'], { cwd: root });
  if (d.status !== 0) { out('probe: NOT_RUN(no_git) · --changed needs a git repository with a commit'); process.exit(2); }
  files = new Set([...d.stdout.split('\n'), ...u.stdout.split('\n')].map((s) => s.trim()).filter(Boolean));
}
// Each probe's file pattern is compiled once (not once per file: 1,000 probes x 50,000 files).
const fileRes = active.map((p) => { try { return new RegExp(p.files, 'i'); } catch { return null; } });
const findings = []; const t0 = Date.now(); const list = [];
walk(root, (abs, rel) => {
  if (files && !files.has(rel)) return;
  if (/(^|\/)probes\.json$/.test(rel)) return; // the detectors' own examples are not findings
  if (/\.(png|jpe?g|gif|webp|ico|pdf|zip|gz|woff2?|ttf|mp[34]|wav|onnx|bin|so|dll|exe|lock)$/i.test(rel) || /\.d\.[cm]?ts$|\.min\.(js|css)$|\.map$/i.test(rel) || /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$/.test(rel)) return;
  if (fileRes.some((re) => re && re.test(rel))) list.push({ abs, rel });
}, { maxSize: 512_000, include: new Set(['.claude', 'ios', 'android']), skipRel: ['.claude/ultron', '.claude/worktrees', '.claude/projects'] });
const scanned = list.length;
const g = await guarded({ mode: 'scan', probes: active, files: list, budgetMs: Number(a.budget || 3000) });
for (const h of g.hits) { const p = active[h.hit]; findings.push({ domain: p.domain, id: p.id, severity: p.severity, file: list[h.f].rel, lines: h.lines, message: p.message, fix: p.fix, see: p.see ? `knowledge/domains/${p.domain}/${String(p.see).split('#')[0]}` : `knowledge/domains/${p.domain}/MODULE.md` }); }
const stopped = g.slow.map((s) => `${s.probe.domain}/${s.probe.id}${s.file ? ` (on ${s.file})` : ''}`);
findings.sort((x, y) => SEVERITIES.indexOf(x.severity) - SEVERITIES.indexOf(y.severity) || x.file.localeCompare(y.file));
// Two domains can describe the same mistake (for example a request with no timeout): one lead per file and first line.
{ const seen = new Map();
  const keep = []; for (const f of findings) { const key = `${f.file}:${f.lines[0]}`; const prev = seen.get(key); if (prev) { (prev.also ||= []).push(`${f.domain}/${f.id}`); continue; } seen.set(key, f); keep.push(f); }
  findings.length = 0; findings.push(...keep); }
const high = findings.filter((f) => f.severity === 'high').length;
const state = a.strict && high ? 'FAIL' : 'PASS';
const max = Number(a.max) || 40;
if (a.json) console.log(JSON.stringify({ verdict: { state }, basis, domains: ids, probes: active.length, files: scanned, ms: Date.now() - t0, stopped, findings }));
else {
  out(`probe: ${findings.length ? `${findings.length} lead(s), ${high} high` : 'no leads'} · ${active.length} probes from ${ids.length} domain(s) (${basis}) · ${scanned} files · ${Date.now() - t0}ms`);
  for (const f of findings.slice(0, max)) out(`  ${f.severity.padEnd(6)} ${f.file}:${f.lines.join(',')}  [${f.domain}/${f.id}${f.also ? ' +' + f.also.join(' +') : ''}] ${f.message}\n         fix: ${f.fix}`);
  if (findings.length > max) out(`  … ${findings.length - max} more (--max ${findings.length} or --json)`);
  if (stopped.length) out(`  stopped (too slow, skipped for this run): ${stopped.join(', ')}`);
  if (findings.length) out('  Leads, not verdicts: read the named lines and confirm before changing anything; a false lead needs no action.');
}
process.exit(state === 'FAIL' ? 1 : 0);
