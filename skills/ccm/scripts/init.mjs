#!/usr/bin/env node
// Install, update, roll back or remove the ultron harness in a project. Transactional: validate, plan, back up, write, verify.
// Usage: node <skill>/scripts/init.mjs [projectDir] [--dry-run] [--update] [--force] [--no-hooks] [--no-agents | --all-agents] [--ci] [--json]
//        node <skill>/scripts/init.mjs [projectDir] --rollback          restore the files changed by the last install/update
//        node <skill>/scripts/init.mjs [projectDir] --uninstall         remove only what ultron installed (data in .ultron/ kept)
//   tools      -> .claude/ultron/*.mjs + config.json + manifest.json (hashes of what we wrote)
//   hooks      -> merged into .claude/settings.json (your own hooks and keys are kept)
//   context cap -> "autoCompactWindow": 150000 in .claude/settings.json when the project sets none (--no-compact-cap skips;
//                 a smaller conversation makes every later message cheaper; work state lives in the repo)
//   subagents  -> .claude/agents/ultron-{qa,reviewer,scout}.md (--all-agents: also the 8 specialists)
//   CLAUDE.md  -> a managed block (created, appended or replaced; the rest of the file is untouched)
//   --ci       -> .github/workflows/ultron.yml (gate, features, smoke, visual, preflight on every pull request)
//   domain rules -> .claude/rules/ultron-<domain>.md for the domains this repo is made of (path-scoped: they load only
//                 when Claude works on matching files and point to the right knowledge module; --no-rules skips)
//   .gitignore, PROGRESS.md, DECISIONS.md (created only if missing), integrity baseline, v4 evidence migration
// Files you edited after install are kept on --update (reported) unless --force. Backups: .ultron/backups/<time>/
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { atomicWrite, sha256Sync, readJsonc, KIT_VERSION } from '../kit/_lib.mjs';
import { loadFeatures, migrateLegacy, readLedger } from '../kit/_features.mjs';
import { repoSignals } from '../kit/_domains.mjs';

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const root = path.resolve(args.find((x) => !x.startsWith('--')) || process.cwd());
const rel = (p) => path.relative(root, p).replace(/\\/g, '/');
const KIT = path.join(root, '.claude', 'ultron');
const MANIFEST = path.join(KIT, 'manifest.json');
const SETTINGS = path.join(root, '.claude', 'settings.json');
const say = (s) => { if (!flag('--json')) console.log(s); };
const die = (msg, code = 1) => { if (flag('--json')) console.log(JSON.stringify({ ok: false, error: msg })); else console.log(`init: REFUSED ${msg}`); process.exit(code); };
const KNOWN_FLAGS = new Set(['--dry-run', '--update', '--force', '--no-hooks', '--no-agents', '--all-agents', '--ci', '--no-compact-cap', '--json', '--rollback', '--uninstall', '--help', '--no-rules']);
const COMPACT_CAP = 150000;
if (flag('--help')) { console.log('Usage: node <skill>/scripts/init.mjs [projectDir] [--dry-run] [--update] [--force] [--no-hooks] [--no-agents | --all-agents] [--ci] [--no-compact-cap] [--no-rules] [--json] | --rollback | --uninstall'); process.exit(0); }
for (const a of args) if (a.startsWith('--') && !KNOWN_FLAGS.has(a)) die(`unknown option ${a} (nothing was changed; see --help)`, 2);
if (flag('--no-agents') && flag('--all-agents')) die('--no-agents and --all-agents contradict each other (nothing was changed)', 2);
const hashFile = (f) => { try { return sha256Sync(fs.readFileSync(f, 'utf8')); } catch { return null; } };

// ---------- 1. validate the destination ----------
const home = os.homedir();
const FORBIDDEN = [path.parse(root).root, home, '/usr', '/etc', '/bin', '/sbin', '/var', '/opt', '/System', '/Library', 'C:\\Windows', 'C:\\Program Files', 'C:\\Program Files (x86)'].map((p) => path.resolve(p).toLowerCase());
if (FORBIDDEN.includes(root.toLowerCase())) die(`${root} is a system or home folder; run init inside a project folder`);
if (fs.existsSync(root) && !fs.statSync(root).isDirectory()) die(`${root} is a file, not a folder`);
if ([home, path.join(home, 'Desktop'), path.join(home, 'Documents'), path.join(home, 'Downloads')].map((p) => p.toLowerCase()).includes(root.toLowerCase())) die(`${root} is a personal folder, not a project; create a project folder first`);

const manifest = readJsonc(MANIFEST);
const installed = manifest ? manifest.version : fs.existsSync(path.join(KIT, 'gate.mjs')) ? '4.x' : null;

if (flag('--rollback')) rollback();
else if (flag('--uninstall')) uninstall();
else install();

// ---------- install / update ----------
function install() {
  const ops = []; const notes = []; const kept = [];
  const plan = (file, content, why, { owned = true } = {}) => {
    const exists = fs.existsSync(file); const cur = exists ? fs.readFileSync(file, 'utf8') : null;
    if (exists && cur === content) return;
    const recorded = manifest && manifest.files && manifest.files[rel(file)];
    const userEdited = exists && owned && recorded && hashFile(file) !== recorded;
    if (userEdited && !flag('--force')) { kept.push(rel(file)); return; }
    ops.push({ file, content, action: exists ? 'update' : 'create', why, owned });
  };
  // 2. validate existing configuration before touching anything
  let settings = {};
  if (!flag('--no-hooks') && fs.existsSync(SETTINGS)) {
    const raw = fs.readFileSync(SETTINGS, 'utf8');
    try { settings = JSON.parse(raw.replace(/^\uFEFF/, '')); }
    catch {
      const loose = readJsonc(SETTINGS);
      if (!loose) die(`${rel(SETTINGS)} is not valid JSON; fix it first (nothing was changed)`);
      if (!flag('--force')) die(`${rel(SETTINGS)} contains comments or trailing commas; rewriting it would drop them. Re-run with --force to accept that, or --no-hooks and add the hooks yourself (nothing was changed)`);
      settings = loose; notes.push(`${rel(SETTINGS)}: comments/trailing commas were dropped (--force)`);
    }
    if (settings.hooks && typeof settings.hooks !== 'object') die(`${rel(SETTINGS)}: "hooks" is not an object (nothing was changed)`);
  }
  const cfgFile = path.join(KIT, 'config.json');
  if (fs.existsSync(cfgFile) && !readJsonc(cfgFile)) die(`${rel(cfgFile)} is not valid JSON; fix or delete it (nothing was changed)`);
  const L = loadFeatures(root);
  if (fs.existsSync(path.join(root, 'features.json')) && !L.ok) notes.push(`features.json: ${L.error} (left as is; fix with feat.mjs check)`);
  if (installed && !flag('--update') && installed !== KIT_VERSION) notes.push(`ultron ${installed} is installed; updating to ${KIT_VERSION}`);

  // 3. prepare every change in memory
  for (const f of fs.readdirSync(path.join(SKILL, 'kit')).filter((x) => x.endsWith('.mjs')).sort()) plan(path.join(KIT, f), fs.readFileSync(path.join(SKILL, 'kit', f), 'utf8'), 'tool');
  if (!fs.existsSync(cfgFile)) plan(cfgFile, JSON.stringify({ stopGate: 'fast', compressBash: true, pkgGuard: true, pkgUnknown: 'ask' }, null, 2) + '\n', 'config', { owned: false });
  plan(path.join(KIT, 'VERSION'), `ccm kit ${KIT_VERSION}\n`, 'version');
  const routesFile = path.join(SKILL, 'knowledge', 'domains', 'routes.json');
  if (fs.existsSync(routesFile)) {
    const routesTxt = fs.readFileSync(routesFile, 'utf8');
    plan(path.join(KIT, 'routes.json'), routesTxt, 'tool');
    // Path-scoped rules: Claude Code loads .claude/rules/*.md with a "paths:" list only when it works on matching files,
    // so each domain's pointer costs nothing until that part of the repo is touched.
    if (!flag('--no-rules')) {
      const routes = JSON.parse(routesTxt); const sig = repoSignals(root, routes);
      const picked = Object.entries(sig).filter(([, v]) => v.files.length).sort((a, b) => b[1].score - a[1].score).slice(0, 6);
      for (const [id] of picked) {
        const globs = (routes.domains[id].files || []).slice(0, 12);
        const body = ['---', 'paths:', ...globs.map((g) => `  - "${g}"`), '---', `# ultron domain: ${id}`, '',
          `Before changing files that match these paths, read the Claude Code Max module for this domain once per session. Print its location with:`,
          '', '```bash', `node .claude/ultron/route.mjs --module ${id}`, '```', '',
          'Follow its Rules, Verify and Review checklist sections. For a task that spans several areas, run `node .claude/ultron/route.mjs --task "<the task>"` and read at most the 3 modules it prints.',
          '', '<!-- written by Claude Code Max init.mjs; edit freely (an edited file is kept on --update), or remove with init.mjs --uninstall -->', ''].join('\n');
        plan(path.join(root, '.claude', 'rules', `ultron-${id}.md`), body, 'rule');
      }
    }
  }
  const next = JSON.parse(JSON.stringify(settings));
  const whyS = [];
  if (!flag('--no-hooks')) {
    const cmd = (m) => ({ type: 'command', command: `node "\${CLAUDE_PROJECT_DIR}/.claude/ultron/hook.mjs" ${m}` });
    const OURS = {
      SessionStart: [{ matcher: 'startup|resume|clear|compact', hooks: [{ ...cmd('session'), timeout: 15 }] }],
      PreToolUse: [{ matcher: 'Bash|PowerShell', hooks: [{ ...cmd('pre-bash'), timeout: 30 }] }, { matcher: 'Read|Edit|Write|MultiEdit|Grep|NotebookEdit', hooks: [{ ...cmd('pre-file'), timeout: 10 }] }],
      PostToolUse: [{ matcher: 'Bash|PowerShell', hooks: [{ ...cmd('post-bash'), timeout: 15 }] }, { matcher: 'Edit|Write|MultiEdit', hooks: [{ ...cmd('post-edit'), timeout: 10 }] }, { matcher: 'Read', hooks: [{ ...cmd('post-read'), timeout: 5 }] }],
      PostToolUseFailure: [{ matcher: 'Bash|PowerShell', hooks: [{ ...cmd('post-fail'), timeout: 10 }] }],
      PreCompact: [{ hooks: [{ ...cmd('pre-compact'), timeout: 10 }] }],
      Stop: [{ hooks: [{ ...cmd('stop'), timeout: 180 }] }],
    };
    next.hooks = next.hooks || {};
    for (const [ev, groups] of Object.entries(OURS)) {
      const keptGroups = (next.hooks[ev] || []).map((g) => ({ ...g, hooks: (g.hooks || []).filter((h) => !String(h.command || '').includes('.claude/ultron/hook.mjs')) })).filter((g) => g.hooks.length);
      next.hooks[ev] = [...keptGroups, ...groups];
    }
    whyS.push('hooks');
  }
  // Context cap: compact at 150k instead of the model default (up to ~400k on 1M models). Never overrides a value the
  // project already set; an earlier opt-out (--no-compact-cap) is remembered in the manifest.
  let compactCap = manifest && manifest.compactCap !== undefined ? manifest.compactCap : null;
  if (flag('--no-compact-cap')) { if (compactCap && next.autoCompactWindow === compactCap) delete next.autoCompactWindow; compactCap = false; }
  else if (next.autoCompactWindow === undefined && compactCap !== false) { next.autoCompactWindow = COMPACT_CAP; compactCap = COMPACT_CAP; whyS.push(`autoCompactWindow ${COMPACT_CAP}`); }
  if (whyS.length || JSON.stringify(next) !== JSON.stringify(settings)) plan(SETTINGS, JSON.stringify(next, null, 2) + '\n', whyS.join(' + ') || 'settings', { owned: false });
  // Core subagents by default (each installed agent's description costs context in every session);
  // specialists with --all-agents, and any specialist already present is kept up to date.
  const CORE_AGENTS = new Set(['ultron-qa.md', 'ultron-reviewer.md', 'ultron-scout.md']);
  if (!flag('--no-agents')) for (const f of fs.readdirSync(path.join(SKILL, 'agents')).filter((x) => x.endsWith('.md')).sort()) {
    const dest = path.join(root, '.claude', 'agents', f);
    if (CORE_AGENTS.has(f) || flag('--all-agents') || fs.existsSync(dest)) plan(dest, fs.readFileSync(path.join(SKILL, 'agents', f), 'utf8'), 'agent');
  }
  // CI workflow: only with --ci (or when an earlier --ci install recorded it); never overwrites a workflow we did not write.
  {
    const wf = path.join(root, '.github', 'workflows', 'ultron.yml');
    const recorded = manifest && manifest.files && manifest.files[rel(wf)];
    if (flag('--ci') || recorded) {
      if (fs.existsSync(wf) && !recorded) kept.push(`${rel(wf)} (exists and was not written by ultron)`);
      else plan(wf, fs.readFileSync(path.join(SKILL, 'templates', 'ci', 'ultron.yml'), 'utf8'), 'ci');
    }
  }
  const claude = path.join(root, 'CLAUDE.md');
  const BLOCK = fs.readFileSync(path.join(SKILL, 'templates', 'CLAUDE.block.md'), 'utf8').trim();
  let cm = fs.existsSync(claude) ? fs.readFileSync(claude, 'utf8') : '';
  if (/<!-- ultron:start/.test(cm)) cm = cm.replace(/<!-- ultron:start[\s\S]*?<!-- ultron:end -->/, BLOCK);
  else cm = (cm ? cm.trimEnd() + '\n\n' : `# ${path.basename(root)}\n\n`) + BLOCK + '\n';
  if (fs.existsSync(path.join(root, 'AGENTS.md')) && !/^@AGENTS\.md/m.test(cm)) cm = '@AGENTS.md\n\n' + cm;
  plan(claude, cm, 'CLAUDE.md block', { owned: false });
  const gi = path.join(root, '.gitignore'); const g = fs.existsSync(gi) ? fs.readFileSync(gi, 'utf8') : '';
  const need = ['.env*', '!.env.example', '.ultron/'].filter((l) => !g.split(/\r?\n/).includes(l) && !(l === '.env*' && /^\.env\*?$/m.test(g)));
  if (need.length) plan(gi, (g && !g.endsWith('\n') ? g + '\n' : g) + need.join('\n') + '\n', `.gitignore + ${need.join(' ')}`, { owned: false });
  for (const t of ['PROGRESS.md', 'DECISIONS.md']) if (!fs.existsSync(path.join(root, t))) plan(path.join(root, t), fs.readFileSync(path.join(SKILL, 'templates', t), 'utf8'), 'template', { owned: false });

  if (flag('--dry-run')) {
    const out = { ok: true, dryRun: true, installed, version: KIT_VERSION, changes: ops.map((o) => ({ file: rel(o.file), action: o.action, why: o.why })), keptUserEdits: kept, notes };
    if (flag('--json')) console.log(JSON.stringify(out));
    else { say(`init: DRY RUN for ${root} (ultron ${installed || 'not installed'} -> ${KIT_VERSION}); nothing written`); for (const o of ops) say(`  ${o.action.padEnd(6)} ${rel(o.file)}  (${o.why})`); for (const k of kept) say(`  keep   ${k}  (you edited it; --force to overwrite)`); for (const n of notes) say(`  note   ${n}`); if (!ops.length) say('  nothing to change'); }
    return;
  }

  if (!ops.length && installed === KIT_VERSION) {
    if (flag('--json')) console.log(JSON.stringify({ ok: true, root, version: KIT_VERSION, changes: [], keptUserEdits: kept, notes }));
    else { for (const k of kept) say(`= kept your edited ${k} (--force to overwrite)`); for (const n of notes) say('  ' + n); say(`init: OK ultron ${KIT_VERSION} already up to date in ${root} (nothing written)`); }
    return;
  }
  // 4. back up, then write atomically; roll back everything on the first error
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const bdir = path.join(root, '.ultron', 'backups', stamp);
  const record = [];
  try {
    fs.mkdirSync(bdir, { recursive: true });
    if (!fs.existsSync(path.join(root, '.ultron', '.gitignore'))) fs.writeFileSync(path.join(root, '.ultron', '.gitignore'), '*\n');
    for (const o of ops) {
      const existed = fs.existsSync(o.file);
      if (existed) { const dest = path.join(bdir, rel(o.file)); fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.copyFileSync(o.file, dest); }
      record.push({ file: rel(o.file), existed });
      atomicWrite(o.file, o.content);
      if (process.env.ULTRON_INIT_FAIL_AT && rel(o.file) === process.env.ULTRON_INIT_FAIL_AT) throw new Error('simulated failure (test)');
    }
    // verify what we wrote, then record the manifest
    for (const o of ops) if (hashFile(o.file) !== sha256Sync(o.content)) throw new Error(`verification failed for ${rel(o.file)}`);
    if (!flag('--no-hooks') && !JSON.parse(fs.readFileSync(SETTINGS, 'utf8')).hooks) throw new Error('settings.json lost its hooks');
    const files = { ...((manifest && manifest.files) || {}) };
    for (const o of ops) if (o.owned) files[rel(o.file)] = sha256Sync(o.content);
    for (const f of fs.readdirSync(KIT).filter((x) => x.endsWith('.mjs'))) if (!files[`.claude/ultron/${f}`] && fs.existsSync(path.join(SKILL, 'kit', f))) files[`.claude/ultron/${f}`] = hashFile(path.join(KIT, f));
    const mPrev = fs.existsSync(MANIFEST); if (mPrev) fs.copyFileSync(MANIFEST, path.join(bdir, 'manifest.prev.json'));
    record.push({ file: rel(MANIFEST), existed: mPrev });
    atomicWrite(MANIFEST, JSON.stringify({ version: KIT_VERSION, installedAt: (manifest && manifest.installedAt) || new Date().toISOString(), updatedAt: new Date().toISOString(), hooks: !flag('--no-hooks'), compactCap, skillDir: SKILL, files, lastBackup: rel(bdir) }, null, 1) + '\n');
    atomicWrite(path.join(bdir, 'backup.json'), JSON.stringify({ at: new Date().toISOString(), from: installed, to: KIT_VERSION, files: record }, null, 1));
  } catch (e) {
    for (const r of record.reverse()) {
      const f = path.join(root, r.file); const b = path.join(bdir, r.file);
      try { if (r.existed && fs.existsSync(b)) fs.copyFileSync(b, f); else if (!r.existed) fs.rmSync(f, { force: true }); } catch {}
    }
    if (fs.existsSync(path.join(bdir, 'manifest.prev.json'))) fs.copyFileSync(path.join(bdir, 'manifest.prev.json'), MANIFEST);
    die(`install failed and was rolled back (${e.message}); your files are as they were`, 1);
  }

  // 5. after-write steps that only add data
  const extra = [];
  if (fs.existsSync(path.join(root, '.git'))) {
    const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
    if (head.status === 0) {
      const sf = path.join(root, '.ultron', 'state.json'); const st = readJsonc(sf) || {};
      if (!st.baselineSha) { st.baselineSha = head.stdout.trim(); atomicWrite(sf, JSON.stringify(st, null, 1)); extra.push(`baseline ${st.baselineSha.slice(0, 7)} (integrity diffs are measured from here)`); }
    }
  }
  const L2 = loadFeatures(root);
  if (L2.ok && !readLedger(root).exists) { const n = migrateLegacy(root, L2); if (n) extra.push(`migrated ${n} passing feature(s) as legacy v4 evidence; run "node .claude/ultron/feat.mjs verify --passed" for full v5 evidence`); }

  const summary = { ok: true, root, from: installed, version: KIT_VERSION, changes: ops.map((o) => ({ file: rel(o.file), action: o.action, why: o.why })), keptUserEdits: kept, notes, extra, backup: rel(bdir) };
  if (flag('--json')) { console.log(JSON.stringify(summary)); return; }
  const by = (w) => ops.filter((o) => o.why === w);
  if (by('tool').length) say(`+ tools: ${by('tool').length} file(s) ${installed ? 'updated' : 'installed'} -> .claude/ultron/`);
  if (by('rule').length) say(`+ rules: ${by('rule').map((o) => path.basename(o.file, '.md').replace(/^ultron-/, '')).join(', ')} -> .claude/rules/ (path-scoped pointers to the domain modules)`);
  for (const o of ops.filter((o) => o.why !== 'tool' && o.why !== 'rule')) say(`+ ${rel(o.file)}: ${o.action} (${o.why})`);
  for (const k of kept) say(`= kept your edited ${k} (--force to overwrite)`);
  for (const x of [...notes, ...extra]) say(`  ${x}`);
  if (!ops.length) say('= already up to date');
  if (ops.some((o) => o.why === 'agent' && o.action === 'create')) say('  agents: Claude Code picks up new subagents within seconds; if one is not listed yet, spawn a general-purpose agent with its file body');
  say(`init: OK ultron ${KIT_VERSION} in ${root} · backup ${rel(bdir)} (undo: init.mjs --rollback)`);
}

// ---------- rollback ----------
function rollback() {
  const broot = path.join(root, '.ultron', 'backups');
  const last = fs.existsSync(broot) ? fs.readdirSync(broot).filter((d) => fs.existsSync(path.join(broot, d, 'backup.json'))).sort().pop() : null;
  if (!last) die('no backup to roll back to');
  const bdir = path.join(broot, last); const b = JSON.parse(fs.readFileSync(path.join(bdir, 'backup.json'), 'utf8'));
  if (flag('--dry-run')) { say(`init: DRY RUN rollback of ${last}`); for (const r of b.files) say(`  ${r.existed ? 'restore' : 'remove '} ${r.file}`); return; }
  for (const r of b.files) {
    const f = path.join(root, r.file);
    if (r.file === rel(MANIFEST)) { if (fs.existsSync(path.join(bdir, 'manifest.prev.json'))) fs.copyFileSync(path.join(bdir, 'manifest.prev.json'), f); else fs.rmSync(f, { force: true }); continue; }
    if (r.existed) fs.copyFileSync(path.join(bdir, r.file), f); else fs.rmSync(f, { force: true });
  }
  fs.renameSync(bdir, bdir + '-rolled-back');
  say(`init: ROLLED BACK ${last} (${b.files.length} file(s)) to ultron ${b.from || 'not installed'}`);
}

// ---------- uninstall ----------
function uninstall() {
  if (!installed) die('ultron is not installed here');
  const files = (manifest && manifest.files) || Object.fromEntries(fs.readdirSync(KIT).filter((f) => f.endsWith('.mjs')).map((f) => [`.claude/ultron/${f}`, null]));
  const remove = []; const keep = [];
  for (const [r, h] of Object.entries(files)) { const f = path.join(root, r); if (!fs.existsSync(f)) continue; if (h && hashFile(f) !== h && !flag('--force')) keep.push(r); else remove.push(r); }
  remove.push('.claude/ultron/VERSION', '.claude/ultron/manifest.json');
  let settings = null; try { settings = JSON.parse(fs.readFileSync(SETTINGS, 'utf8')); } catch {}
  const claude = path.join(root, 'CLAUDE.md'); const cm = fs.existsSync(claude) ? fs.readFileSync(claude, 'utf8') : '';
  if (flag('--dry-run')) { say('init: DRY RUN uninstall'); for (const r of remove) say(`  remove ${r}`); for (const k of keep) say(`  keep   ${k} (you edited it)`); say('  edit   .claude/settings.json (remove ultron hooks and the autoCompactWindow ultron set), CLAUDE.md (remove ultron block)'); say('  keep   features.json, PROGRESS.md, DECISIONS.md, .ultron/ (your data), .claude/ultron/config.json'); return; }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-'); const bdir = path.join(root, '.ultron', 'backups', stamp + '-uninstall'); const record = [];
  const backup = (r) => { const f = path.join(root, r); if (!fs.existsSync(f)) return; const d = path.join(bdir, r); fs.mkdirSync(path.dirname(d), { recursive: true }); fs.copyFileSync(f, d); record.push({ file: r, existed: true }); };
  for (const r of remove) { backup(r); fs.rmSync(path.join(root, r), { force: true }); }
  const capOurs = settings && manifest && manifest.compactCap && settings.autoCompactWindow === manifest.compactCap;
  if (settings && (settings.hooks || capOurs)) {
    backup('.claude/settings.json');
    if (capOurs) delete settings.autoCompactWindow;
    for (const ev of Object.keys(settings.hooks || {})) { settings.hooks[ev] = settings.hooks[ev].map((g) => ({ ...g, hooks: (g.hooks || []).filter((h) => !String(h.command || '').includes('.claude/ultron/hook.mjs')) })).filter((g) => g.hooks.length); if (!settings.hooks[ev].length) delete settings.hooks[ev]; }
    if (settings.hooks && !Object.keys(settings.hooks).length) delete settings.hooks;
    atomicWrite(SETTINGS, JSON.stringify(settings, null, 2) + '\n');
  }
  if (/<!-- ultron:start/.test(cm)) { backup('CLAUDE.md'); atomicWrite(claude, cm.replace(/\n*<!-- ultron:start[\s\S]*?<!-- ultron:end -->\n?/, '\n').replace(/\n{3,}/g, '\n\n')); }
  fs.mkdirSync(bdir, { recursive: true }); atomicWrite(path.join(bdir, 'backup.json'), JSON.stringify({ at: new Date().toISOString(), from: installed, to: null, files: record }, null, 1));
  say(`init: UNINSTALLED ultron ${installed}: removed ${remove.length} file(s), hooks and the CLAUDE.md block${keep.length ? `; kept your edited ${keep.join(', ')}` : ''}. Kept your data (features.json, PROGRESS.md, DECISIONS.md, .ultron/). Backup ${rel(bdir)}`);
}
