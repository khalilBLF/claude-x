#!/usr/bin/env node
// features.json manager: the only path to "verified".
// Usage: node feat.mjs [list]                   status of every feature (verified, todo, stale, regressed, unverified)
//        node feat.mjs next                     next feature whose dependencies are verified
//        node feat.mjs check                    validate the contract (ids, steps, deps, cycles, evidence)
//        node feat.mjs done <id> [--commit] [--profile desktop,dark] [--matrix] [--skip-gate (recorded as gate NOT_RUN, shown in list)]
//              verifies: gate --fast PASS (or nothing to check) + acceptance steps PASS (browser too if UI) + deps verified;
//              then writes evidence (ledger + features.json). Never commits unless --commit is given.
//        node feat.mjs verify <id>|--passed|--all   re-run verification to refresh evidence (after clone, v4 migration, staleness)
//        node feat.mjs reopen <id> --reason "..."   mark a feature as needing revalidation (prior evidence kept)
//        node feat.mjs migrate                  v4 -> v5: label existing v4 evidence as legacy in the ledger
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseArgs, findRoot, runSync, runAsync, gitShort, PASS, NOT_RUN, KIT_VERSION } from './_lib.mjs';
import { loadFeatures, saveFeatures, validate, featureStatus, readLedger, writeLedger, recordVerified, gitRef, migrateLegacy } from './_features.mjs';

const KIT = path.dirname(fileURLToPath(import.meta.url));
const a = parseArgs(process.argv.slice(2), ['commit', 'no-commit', 'skip-gate', 'passed', 'all', 'matrix', 'json']);
const [cmd = 'list', id] = a._;
// The folder that holds features.json, even when run from a package inside a monorepo (apps/web has its own package.json).
const root = (() => { for (let d = process.cwd(); ; d = path.dirname(d)) { if (fs.existsSync(path.join(d, 'features.json'))) return d; if (path.dirname(d) === d || fs.existsSync(path.join(d, '.git'))) return findRoot(); } })();
// The last output line that is a JSON object with the given key (a warning printed after it must not hide the result).
const lastJson = (out, keyName) => { for (const l of String(out || '').trim().split('\n').reverse()) { if (!l.startsWith('{')) continue; try { const j = JSON.parse(l); if (j && j[keyName] !== undefined) return j; } catch {} } return null; };
const L = loadFeatures(root);
if (!L.ok) { console.log(`feat: ${L.error}${L.error === 'no features.json' ? '. Write it during PLAN (modes/build.md) first.' : ''}`); process.exit(2); }
const ICON = { verified: '[x]', todo: '[ ]', stale: '[~]', regressed: '[!]', unverified: '[?]' };
const sorted = () => [...L.list].sort((x, y) => (x.priority ?? 99) - (y.priority ?? 99));
const byId = (x) => L.list.find((f) => f.id === x);
const ago = (iso) => { if (!iso) return ''; const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 60 ? `${m}m ago` : m < 2880 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`; };

async function verifyOne(f) {
  const status = featureStatus(root, L.list);
  const blockers = (f.dependsOn || []).filter((d) => !byId(d) || status.get(d).status !== 'verified');
  if (blockers.length) return { ok: false, msg: `REFUSED ${f.id} - depends on ${blockers.join(', ')}, not verified yet` };
  const problems = validate(L.list).filter((p) => p.level === 'error' && p.id === f.id);
  if (problems.length) return { ok: false, msg: `REFUSED ${f.id} - invalid definition: ${problems.map((p) => p.msg).join('; ')}` };
  let gate = null;
  if (a['skip-gate']) gate = { verdict: { state: NOT_RUN, reason: 'skipped', detail: '--skip-gate' }, steps: [], pm: null };
  else { const g = await runAsync(process.execPath, [path.join(KIT, 'gate.mjs'), root, '--fast', '--json'], { cwd: root, timeoutMs: 20 * 60_000 }); gate = lastJson(g.out, 'verdict'); if (!gate) gate = { error: g.timedOut ? 'timeout' : g.spawnError || 'exit ' + g.code }; }
  if (gate.error) return { ok: false, msg: `REFUSED ${f.id} - the gate produced no result (${gate.error})` };
  const gv = gate.verdict;
  const gateOk = gv.state === PASS || (gv.state === NOT_RUN && (gv.reason === 'not_applicable' || (gv.reason === 'skipped' && a['skip-gate'])));
  if (!gateOk) return { ok: false, msg: `REFUSED ${f.id} - gate is ${gv.state}${gv.reason ? '(' + gv.reason + ')' : ''}:\n` + gate.steps.filter((s) => s.state !== PASS).map((s) => `  ${s.state} ${s.name}${s.reason ? ` (${s.reason}: ${s.detail})` : ''}${s.log ? ' · log ' + s.log : ''}`).join('\n') };
  // Mobile-only features ("platforms" without "web") are proven on a device through mobile.mjs (Maestro), never by web flows.
  const mobileOnly = Array.isArray(f.platforms) && f.platforms.length && !f.platforms.includes('web');
  const flowArgs = mobileOnly ? [path.join(KIT, 'mobile.mjs'), root, f.id, '--json']
    : [path.join(KIT, 'flow.mjs'), root, f.id, '--json', '--no-record', ...(a.matrix ? ['--matrix'] : []), ...(a.profile ? ['--profile', String(a.profile)] : [])];
  const fl = await runAsync(process.execPath, flowArgs, { cwd: root, timeoutMs: 20 * 60_000 });
  let flow = lastJson(fl.out, mobileOnly ? 'verdict' : 'state');
  if (flow && mobileOnly) flow = { state: flow.verdict.state, results: (flow.features || []).map((x) => ({ ...x, error: x.detail })) };
  if (!flow) return { ok: false, msg: `REFUSED ${f.id} - acceptance run produced no result (${fl.timedOut ? 'timeout' : 'exit ' + fl.code}):\n${fl.out.split('\n').slice(0, 6).join('\n')}` };
  if (flow.state !== PASS) {
    const r = flow.results.find((x) => x.state !== PASS) || {};
    return { ok: false, msg: `REFUSED ${f.id} - acceptance ${flow.state}${r.reason ? '(' + r.reason + ')' : ''}${r.failedAt ? ` at step ${r.failedAt}: ${r.step}` : ''}\n  ${r.error || ''}${(r.snapshot || []).map((s) => '\n  ' + s).join('')}${r.shot ? '\n  screenshot: ' + r.shot : ''}` };
  }
  const browser = flow.results.some((r) => r.profile) ? 'chromium (playwright)' : null;
  const ev = {
    commands: [`gate --fast`, mobileOnly ? `mobile ${f.id}` : `flow ${f.id}${a.matrix ? ' --matrix' : ''}`],
    gate: { state: gv.state, reason: gv.reason || null, steps: gate.steps.map((s) => `${s.name}:${s.state}${s.reason ? '(' + s.reason + ')' : ''}`) },
    acceptance: { state: PASS, steps: (f.steps || []).length, profiles: flow.results.map((r) => r.profile).filter(Boolean), ms: flow.results.reduce((s, r) => s + (r.ms || 0), 0), warnings: flow.results.flatMap((r) => r.warnings || []).slice(0, 5) },
    env: { node: process.versions.node, platform: `${os.platform()}-${os.arch()}`, browser, pm: gate.pm && gate.pm.pm },
    git: gitRef(root),
  };
  recordVerified(root, L, f, ev);
  return { ok: true, msg: `DONE ${f.id} · gate ${gv.state === NOT_RUN && gv.reason === 'skipped' ? 'NOT_RUN(skipped: verified WITHOUT typecheck/lint/tests)' : gv.state + (gv.reason ? '(' + gv.reason + ')' : '')} · ${ev.acceptance.steps} steps PASS${ev.acceptance.profiles.length > 1 ? ` on ${ev.acceptance.profiles.length} profiles` : ''}${ev.git.commit ? ` · at ${ev.git.commit.slice(0, 8)}${ev.git.dirty ? ' (+uncommitted changes)' : ''}` : ''}` };
}

if (cmd === 'list') {
  const st = featureStatus(root, L.list); const ledger = readLedger(root);
  for (const f of sorted()) {
    const s = st.get(f.id); const e = s.entry;
    console.log(`${ICON[s.status]} ${f.id} ${(f.title || f.description || '').slice(0, 60)}${s.status === 'verified' ? `  · ${ago(e.verifiedAt)}${e.legacy ? ' (legacy v4 evidence: re-verify for full evidence)' : ''}${e.gate && e.gate.reason === 'skipped' ? ' (gate was SKIPPED)' : ''}` : ''}${s.why && s.status !== 'verified' ? `  · ${s.status.toUpperCase()}: ${s.why}` : ''}${(f.dependsOn || []).length ? `  · needs ${f.dependsOn.join(',')}` : ''}`);
  }
  const count = (k) => [...st.values()].filter((s) => s.status === k).length;
  if (ledger.tampered) console.log(`WARN evidence ledger: ${ledger.tampered}`);
  console.log(`feat: ${count('verified')}/${L.list.length} verified${['stale', 'regressed', 'unverified'].map((k) => count(k) ? `, ${count(k)} ${k}` : '').join('')}`);
  process.exit(count('unverified') ? 1 : 0);
} else if (cmd === 'next') {
  const st = featureStatus(root, L.list);
  const open = sorted().filter((f) => st.get(f.id).status !== 'verified');
  const ready = open.find((f) => (f.dependsOn || []).every((d) => st.get(d) && st.get(d).status === 'verified'));
  if (!open.length) { console.log('feat: all features verified. Go to VERIFY.'); process.exit(0); }
  if (!ready) { console.log(`feat: ${open.length} open feature(s), all blocked by dependencies: ${open.map((f) => `${f.id}<-${(f.dependsOn || []).join(',')}`).join(' ')}`); process.exit(1); }
  const s = st.get(ready.id);
  console.log(`NEXT ${ready.id} ${ready.title || ready.description || ''}${s.status !== 'todo' ? `  (${s.status}: ${s.why})` : ''}`);
  (ready.steps || []).forEach((x, i) => console.log(`  ${i + 1}. ${x}`));
  if (ready.notes) console.log(`  notes: ${ready.notes}`);
} else if (cmd === 'check') {
  const P = validate(L.list);
  if (L.jsonc) P.push({ level: 'warn', id: '-', msg: 'features.json contains comments or trailing commas; tools rewrite it as plain JSON' });
  const st = featureStatus(root, L.list);
  for (const [fid, s] of st) if (s.status === 'unverified') P.push({ level: 'error', id: fid, msg: `marked passing but ${s.why}` });
  for (const p of P) console.log(`${p.level === 'error' ? 'FAIL' : 'WARN'} ${p.id}: ${p.msg}`);
  const e = P.filter((p) => p.level === 'error').length;
  console.log(`feat: ${e ? 'FAIL' : 'OK'} ${L.list.length} features checked, ${e} error(s), ${P.length - e} warning(s)`);
  process.exit(e ? 1 : 0);
} else if (cmd === 'done' || cmd === 'verify') {
  const targets = id ? [byId(id)] : a.passed ? L.list.filter((f) => f.passes) : a.all ? L.list : [];
  if (!targets.length || targets.some((t) => !t)) { console.log(`feat: no feature ${id || '(give an id, --passed or --all)'}`); process.exit(2); }
  let bad = 0;
  for (const f of targets) { const r = await verifyOne(f); if (!r.ok) bad++; console.log('feat: ' + r.msg); }
  if (a.commit && !bad && fs.existsSync(path.join(root, '.git'))) {
    runSync('git', ['add', '-A'], { cwd: root });
    const c = runSync('git', ['commit', '-q', '-m', `feat(${targets.map((t) => t.id).join(',')}): verified by ultron ${KIT_VERSION}`], { cwd: root });
    console.log(c.status === 0 ? `feat: committed ${gitShort(root, ['rev-parse', '--short', 'HEAD'])} (--commit)` : `feat: nothing committed (${(c.stdout + c.stderr).trim().split('\n')[0] || 'no changes'})`);
  }
  const st = featureStatus(root, L.list);
  console.log(`feat: ${[...st.values()].filter((s) => s.status === 'verified').length}/${L.list.length} verified`);
  process.exit(bad ? 1 : 0);
} else if (cmd === 'reopen') {
  const f = byId(id);
  if (!f) { console.log(`feat: no feature ${id}`); process.exit(2); }
  const ledger = readLedger(root);
  if (!ledger.tampered && ledger.entries[f.id]) { const entries = { ...ledger.entries }; entries[f.id] = { ...entries[f.id], regression: { at: new Date().toISOString(), failedStep: '-', error: `reopened: ${a.reason || 'needs revalidation'}`, command: 'feat reopen' } }; writeLedger(root, entries); }
  f.passes = false; f.evidence = { ...(typeof f.evidence === 'object' && f.evidence ? f.evidence : {}), reopened: `${new Date().toISOString().slice(0, 16)}Z: ${a.reason || 'needs revalidation'}` };
  saveFeatures(L);
  console.log(`feat: REOPENED ${f.id} (prior evidence kept in the ledger)`);
} else if (cmd === 'migrate') {
  const n = migrateLegacy(root, L);
  console.log(`feat: ${n} feature(s) labeled as legacy v4 evidence. Run "feat.mjs verify --passed" for full v5 evidence.`);
} else { console.log('usage: feat.mjs [list|next|check|done <id> [--commit]|verify <id>|--passed|reopen <id> --reason ..|migrate]'); process.exit(2); }
