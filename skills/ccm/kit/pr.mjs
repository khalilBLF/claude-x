#!/usr/bin/env node
// Pull-request body from evidence, not from memory: features and their status, last verdicts, what did not run, the diff.
// Usage: node pr.mjs [dir] [--base main] [--title "..."] [--out .ultron/reports/PR.md] [--json]
// Writes the Markdown body to .ultron/reports/PR.md and prints it. Creating the PR stays a separate, user-approved step
// (for example: gh pr create --title "..." --body-file .ultron/reports/PR.md).
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, findRoot, readState, readJsonc, gitShort, ultronDir, relPath, fmtVerdict, treeFingerprint, KIT_VERSION } from './_lib.mjs';
import { loadFeatures, featureStatus } from './_features.mjs';

const a = parseArgs(process.argv.slice(2), ['json']);
const root = path.resolve(a._[0] || findRoot());
const st = readState(root);
const git = (...args) => gitShort(root, args);
const isRepo = fs.existsSync(path.join(root, '.git'));
const base = a.base || (isRepo && (git('symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD').replace(/^origin\//, '') || (git('rev-parse', '--verify', '--quiet', 'main') ? 'main' : git('rev-parse', '--verify', '--quiet', 'master') ? 'master' : ''))) || '';
const branch = isRepo ? git('rev-parse', '--abbrev-ref', 'HEAD') : '';
const mergeBase = base && isRepo ? git('merge-base', 'HEAD', base) : '';
const range = mergeBase && mergeBase !== git('rev-parse', 'HEAD') ? `${mergeBase}..HEAD` : '';
const lines = [];
const v = (x) => (x ? fmtVerdict(x) : 'NOT_RUN(not run in this workspace)');

// Title: explicit > single commit subject > branch name
const subjects = range ? git('log', '--format=%s', range).split('\n').filter(Boolean) : [];
const title = a.title || (subjects.length === 1 ? subjects[0] : branch && branch !== 'HEAD' ? branch.replace(/[-_/]+/g, ' ').trim() : 'Changes');

lines.push('## Summary');
if (subjects.length) for (const s of subjects.slice(0, 12)) lines.push(`- ${s}`);
else lines.push('- (describe the change in 1-3 lines)');

const L = loadFeatures(root);
const rows = [];
if (L.ok) {
  const status = featureStatus(root, L.list);
  lines.push('', '## Features (acceptance contract)', '', '| ID | Feature | Status | Verified |', '|---|---|---|---|');
  for (const f of L.list) {
    const s = status.get(f.id);
    const when = s.entry && s.entry.verifiedAt ? `${s.entry.verifiedAt.slice(0, 16).replace('T', ' ')}Z${s.entry.git && s.entry.git.commit ? ` @ ${s.entry.git.commit.slice(0, 7)}` : ''}` : '—';
    rows.push({ id: f.id, title: f.title, status: s.status });
    lines.push(`| ${f.id} | ${String(f.title || '').replace(/\|/g, '\\|')} | ${s.status.toUpperCase()}${s.why && s.status !== 'verified' ? ` (${s.why.slice(0, 80).replace(/\|/g, '/')})` : ''} | ${when} |`);
  }
}

lines.push('', '## Verification', '', '| Check | Verdict | When |', '|---|---|---|');
const row = (name, x) => lines.push(`| ${name} | ${x ? v(x.verdict || (x.state ? { state: x.state, reason: x.reason } : x.ok ? { state: 'PASS' } : { state: 'FAIL' })) : 'NOT_RUN(not run)'} | ${x && x.at ? x.at.slice(0, 16).replace('T', ' ') + 'Z' : '—'} |`);
const gateStale = st.lastGate && st.lastGate.ok && st.lastGate.fp !== treeFingerprint(root);
row(`gate${st.lastGate && st.lastGate.fast ? ' (fast)' : ''}${gateStale ? ' ⚠ code changed since this run: re-run it' : ''}`, st.lastGate);
row('smoke', st.lastSmoke);
row('flows', st.lastFlow);
row('visual', st.lastVisual);
row('load', st.lastLoad);
row('migrations (dbcheck)', st.lastDbcheck);
row('API contract', st.lastApi);
row('JS budget', st.lastBundle);
if (st.lastPreview) row(`preview ${st.lastPreview.url}`, st.lastPreview);
const pre = readJsonc(path.join(root, '.ultron', 'reports', 'preflight.json'));
if (pre) {
  const by = (lvl) => (pre.findings || []).filter((f) => f.level === lvl).length;
  lines.push(`| preflight (heuristic) | ${pre.state || '?'} · ${by('fail')} fail, ${by('warn')} warn | ${String(pre.at || '').slice(0, 16).replace('T', ' ')}Z |`);
} else lines.push('| preflight (heuristic) | NOT_RUN(not run) | — |');
const notRun = (st.lastGate && st.lastGate.steps || []).filter((s) => s.state === 'NOT_RUN' && s.reason !== 'skipped').map((s) => `${s.name}: ${s.reason}${s.detail ? ` (${s.detail})` : ''}`);
if (notRun.length) { lines.push('', '**Not run:**'); for (const n of notRun) lines.push(`- ${n}`); }

if (range) {
  const stat = git('diff', '--shortstat', range);
  const files = git('diff', '--name-status', range).split('\n').filter(Boolean);
  lines.push('', '## Diff', '', `\`${base}...${branch}\`: ${stat || 'no changes'}`);
  if (files.length) { lines.push('', '<details><summary>Files</summary>', '', ...files.slice(0, 80).map((f) => `- \`${f.replace(/\t/g, '` `')}\``), ...(files.length > 80 ? [`- … ${files.length - 80} more`] : []), '', '</details>'); }
  const risky = files.map((f) => f.split('\t').pop()).filter((f) => /(auth|session|login|password|payment|checkout|webhook|migration|schema|prisma|\.sql$|security|permission|admin|\.env\.example)/i.test(f));
  if (risky.length) { lines.push('', '## Review focus', ...risky.slice(0, 15).map((f) => `- \`${f}\` (security, money or data shape)`)); }
} else if (isRepo) lines.push('', '## Diff', '', `No commits ahead of \`${base || 'the base branch'}\` yet${git('status', '--porcelain') ? ' (uncommitted changes exist)' : ''}.`);

lines.push('', `<sub>Evidence collected by ultron ${KIT_VERSION}. NOT_RUN means the check proved nothing; it is not a pass.</sub>`);
const body = lines.join('\n') + '\n';
const out = path.resolve(root, a.out || path.join(ultronDir(root, 'reports'), 'PR.md'));
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, body);
if (a.json) console.log(JSON.stringify({ title, base, branch, body: relPath(root, out), features: rows }));
else { console.log(`# ${title}\n`); console.log(body); console.log(`pr: body written to ${relPath(root, out)} · base ${base || '?'} · create it only after the user agrees, e.g. gh pr create --title "${title.replace(/"/g, "'")}" --body-file ${relPath(root, out)}`); }
