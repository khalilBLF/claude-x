#!/usr/bin/env node
// Run acceptance steps from features.json against the real app (server started and stopped for you).
// Usage: node flow.mjs [dir] [F1,F3 | --all | --passed] [--matrix] [--profile desktop,dark,en] [--prod] [--cmd "..."] [--base URL] [--json] [--no-record]
//        node flow.mjs --steps "goto / ;; click \"Buy\" ;; expect \"Added\""      ad-hoc probe (QA), steps separated by ;;
//   default: features not yet passing · --passed: regression run of passing features (a failure is recorded as a regression)
//   --matrix: UI features run on phone+desktop x light+dark · --profile: one explicit profile (view, theme, locale)
// Exit: 0 all PASS · 1 any FAIL · 2 nothing failed but something was NOT_RUN (e.g. no browser).
import fs from 'node:fs';
import path from 'node:path';
import { ACCESS_LOG, parseArgs, findRoot, detectServerCmd, startServer, launchBrowser, compress, writeState, secs, stripAnsi, ERR_RE, PASS, FAIL, NOT_RUN, readConfig } from './_lib.mjs';
import { runFeature, formatResult, needsBrowser } from './_flow.mjs';
import { loadFeatures, recordRegression } from './_features.mjs';

const a = parseArgs(process.argv.slice(2), ['all', 'passed', 'prod', 'matrix', 'json', 'no-record']);
const pos = a._.filter((x) => !/^F[\w.-]*(,|$)/.test(x));
const ids = a._.filter((x) => /^F[\w.-]*(,|$)/.test(x)).flatMap((x) => x.split(',')).filter(Boolean);
const root = path.resolve(pos[0] || findRoot());
const out = []; const say = (l) => out.push(l);

async function main() {
  let pick; let L = null;
  if (a.steps) pick = [{ id: 'PROBE', steps: String(a.steps).split(/\s*;;\s*/).filter(Boolean) }];
  else {
    L = loadFeatures(root);
    if (!L.ok) { console.log(`flow: NOT_RUN ${L.error}`); return 2; }
    const extra = ids.filter((x) => !L.list.some((f) => f.id === x));
    if (extra.length) { console.log(`flow: unknown feature id(s): ${extra.join(', ')}`); return 2; }
    const web = (f) => !(Array.isArray(f.platforms) && f.platforms.length && !f.platforms.includes('web')); // mobile-only features run in mobile.mjs
    pick = ids.length ? L.list.filter((f) => ids.includes(f.id)) : (a.all ? L.list : a.passed ? L.list.filter((f) => f.passes) : L.list.filter((f) => !f.passes)).filter(web);
    if (!pick.length) { console.log(`flow: nothing to run (${L.list.length} features, ${L.list.filter((f) => f.passes).length} passing)`); return 0; }
  }
  const cfg = readConfig(root);
  const profiles = a.matrix ? (cfg.flow && cfg.flow.matrix) || [{ view: 'phone', theme: 'light' }, { view: 'phone', theme: 'dark' }, { view: 'desktop', theme: 'light' }, { view: 'desktop', theme: 'dark' }]
    : a.profile ? [String(a.profile).split(',').reduce((p, w) => (/^(phone|tablet|desktop)$/.test(w) ? { ...p, view: w } : /^(dark|light)$/.test(w) ? { ...p, theme: w } : /^[a-z]{2}(-[A-Z]{2})?$/.test(w) ? { ...p, locale: w } : p), {})] : [{}];
  const t0 = Date.now();
  let srv = null, base = a.base ? String(a.base).replace(/\/$/, '') : null;
  if (!base) {
    const cmd = a.cmd || detectServerCmd(root, { prod: a.prod });
    if (!cmd) { console.log('flow: NOT_RUN cannot tell how to start the app (pass --cmd "..." or --base URL)'); return 2; }
    srv = await startServer({ root, cmd, logName: 'flow-server' });
    if (!srv.base) { console.log(`flow: NOT_RUN server not reachable (${srv.exited !== null ? 'exited ' + srv.exited : 'timeout'}) [${cmd}]`); compress(srv.text).forEach((l) => console.log('  ' + l)); srv.stop(); return 2; }
    base = srv.base;
  }
  let browser = null, why = '';
  if (pick.some((f) => needsBrowser([...(f.steps || []), ...(f.before || []), ...(f.after || [])]))) ({ browser, why } = await launchBrowser(root));
  const results = [];
  for (const f of pick) {
    const ui = needsBrowser([...(f.steps || []), ...(f.before || []), ...(f.after || [])]);
    for (const prof of ui ? profiles : [{}]) {
      const mark = srv ? srv.text.length : 0;
      const serverTail = () => (srv ? stripAnsi(srv.text.slice(mark)).split('\n').filter((l) => ERR_RE.test(l) && !ACCESS_LOG.test(l) && !/warn|deprecat/i.test(l)).map((l) => l.trim()) : []);
      const r = !browser && ui ? { id: f.id, profile: '', state: NOT_RUN, reason: 'unavailable', error: `browser unavailable: ${why}`, warnings: [], dialogs: [], n: (f.steps || []).length } : await runFeature({ root, base, feature: f, browser, profile: prof, serverTail });
      results.push(r); formatResult(r).forEach(say);
      if (r.state === FAIL && L && f.passes && !a['no-record'] && f.id !== 'PROBE') {
        const reg = recordRegression(root, L, f, { failedStep: r.failedAt, error: r.error, command: `flow ${f.id}` });
        say(`  REGRESSION recorded: ${f.id} was passing; now needs revalidation (prior evidence kept in the ledger).`);
        if (reg.likely.length) say(`  changed since it was verified: ${reg.likely.join(', ')}`);
        say(`  next: reproduce with "node .claude/ultron/flow.mjs ${f.id}", fix the cause (modes/fix.md), then "feat.mjs done ${f.id}".`);
      }
    }
  }
  if (browser) await browser.close();
  if (srv) srv.stop();
  const fail = results.filter((r) => r.state === FAIL).length, nr = results.filter((r) => r.state === NOT_RUN).length;
  const state = fail ? FAIL : nr ? NOT_RUN : PASS;
  if (!a.steps) writeState(root, { lastFlow: { at: new Date().toISOString(), ids: [...new Set(results.map((r) => r.id))], state, fail, notRun: nr } });
  if (a.json) console.log(JSON.stringify({ state, results: results.map(({ t0: _, ...r }) => r) }));
  else { console.log(out.join('\n')); console.log(`flow: ${state} ${results.length - fail - nr}/${results.length} passed${nr ? `, ${nr} NOT_RUN` : ''} in ${secs(t0)}`); }
  return state === PASS ? 0 : state === FAIL ? 1 : 2;
}
main().then((c) => setTimeout(() => process.exit(c), 200), (e) => { console.log(`flow: NOT_RUN internal error: ${e.message}`); setTimeout(() => process.exit(2), 200); });
