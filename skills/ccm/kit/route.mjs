#!/usr/bin/env node
// Which domain modules does this task need? Prints at most 3 modules (and the deeper file inside each) to read before
// working, chosen from the task text and the repository's own files and dependencies. Read only those; never the
// whole knowledge folder.
// Usage: node route.mjs [dir] --task "add Arabic receipts to the POS" [--max 3] [--json]
//        node route.mjs [dir]                     repository signals only (what this project is made of)
//        node route.mjs --list                    every domain with its "Load when" line
//        node route.mjs --module <domain>         where that domain's MODULE.md and deeper files are
// A module scoring under two thirds of the top one is printed as a neighbour: read only its Rules and Failure catalog line
// ranges, not the whole file (--full prints every module whole, as before 9.0).
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, findRoot } from './_lib.mjs';
import { loadRoutes, route, modulePath, skillDir, tierOf, moduleSections } from './_domains.mjs';

const a = parseArgs(process.argv.slice(2), ['json', 'list', 'full']);
const root = path.resolve(a._[0] || findRoot());
const routes = loadRoutes(root);
if (!routes) {
  const msg = 'routes.json not found (the skill folder is not reachable from here; set ULTRON_SKILL_DIR or reinstall with init.mjs --update)';
  if (a.json) console.log(JSON.stringify({ verdict: { state: 'NOT_RUN', reason: 'no_routes' }, note: msg })); else console.log(`route: NOT_RUN(no_routes) · ${msg}`);
  process.exit(2);
}
const sd = routes.skill || skillDir(root);
const loc = (p) => (sd ? path.join(sd, p) : p);

if (a.module) {
  const id = String(a.module);
  if (!routes.domains[id]) { console.log(`route: unknown domain "${id}" · known: ${Object.keys(routes.domains).join(', ')}`); process.exit(2); }
  console.log(loc(modulePath(id)));
  for (const e of Object.keys(routes.domains[id].extras || {})) console.log(`  + ${loc(modulePath(id, e))}  (${routes.domains[id].extras[e].slice(0, 5).join(', ')})`);
  process.exit(0);
}
if (a.list) {
  for (const id of Object.keys(routes.domains)) {
    let when = '';
    try { when = (fs.readFileSync(loc(modulePath(id)), 'utf8').match(/^> Load when: (.*?)(?: Skip when:|$)/m) || [])[1] || ''; } catch {}
    console.log(`${id.padEnd(22)} ${when.slice(0, 150)}`);
  }
  process.exit(0);
}

const text = String(a.task || a['--']?.join(' ') || '');
const r = route({ text, root, routes, max: Number(a.max || 3) });
const top = r.picked[0]?.score || 0;
const out = r.picked.map((p) => {
  const tier = a.full ? 'primary' : tierOf(p.score, top);
  const sections = tier === 'secondary' ? moduleSections(loc(modulePath(p.id))).map(({ name, from, to }) => ({ name, from, to })) : [];
  return {
    domain: p.id, score: p.score, tier, module: loc(modulePath(p.id)), sections,
    also: tier === 'primary' ? p.extras.map((e) => loc(modulePath(p.id, e))) : [],
    why: [p.words.length && `words: ${p.words.join(', ')}`, p.repo.files.length && `files: ${p.repo.files.join(', ')}`, p.repo.deps.length && `deps: ${p.repo.deps.join(', ')}`].filter(Boolean).join(' · '),
  };
});
if (a.json) { console.log(JSON.stringify({ basis: r.basis, skill: sd, modules: out })); process.exit(0); }
if (!out.length) { console.log(`route: no domain matched${text ? ' this task' : ''} · work from SKILL.md alone, or name the area (e.g. "databases", "esp32"); list: node route.mjs --list`); process.exit(0); }
console.log(`route (${r.basis === 'task' ? 'from the task' : 'from repo signals only'}): read these, in order, before editing:`);
for (const m of out) {
  const part = m.sections.length ? `  lines ${m.sections.map((x) => `${x.from}-${x.to} (${x.name})`).join(', ')} only` : '';
  console.log(`  ${m.domain.padEnd(22)} ${m.module}${part}${m.why ? `   (${m.why})` : ''}`);
  for (const x of m.also) console.log(`  ${''.padEnd(22)} + ${x}`);
}
