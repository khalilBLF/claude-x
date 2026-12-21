#!/usr/bin/env node
// Build the Claude Code plugin (and a one-plugin marketplace) from this skill folder, with no duplicated sources.
// Usage: node scripts/build-plugin.mjs [outDir] [--owner "Name"] [--json]
// Output: <outDir>/ccm-plugin/ — the marketplace root and the plugin root at once:
//   .claude-plugin/plugin.json, .claude-plugin/marketplace.json, skills/ccm/ (this skill, verbatim),
//   agents/ (the three core subagents), hooks/hooks.json (guards for every project, full harness for opted-in ones),
//   commands/ (status, doctor, verify, route, probe, mutate, pr), evals/ (claude plugin eval suite with a no-plugin baseline),
//   .github/workflows/selftest.yml (Linux/Windows/macOS self-test), README.md.
// Install (once): push the folder to a git repository, then in Claude Code:
//   /plugin marketplace add <owner>/<repo>    then    /plugin install ccm@ccm
// Local try-out without a repository: claude --plugin-dir <outDir>/ccm-plugin
// Validate: claude plugin validate <outDir>/ccm-plugin
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outBase = path.resolve(args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--') && args[i - 1] !== '--json')) || path.join(SKILL, '..', 'dist'));
const root = path.join(outBase, 'ccm-plugin');
const pkg = JSON.parse(fs.readFileSync(path.join(SKILL, 'PACKAGE.json'), 'utf8'));
const owner = opt('--owner', 'Claude Code Max maintainers');
if (path.resolve(root).startsWith(SKILL + path.sep)) { console.error('build-plugin: refusing to build inside the skill folder'); process.exit(2); }

fs.rmSync(root, { recursive: true, force: true });
const SKIP = new Set(['.git', 'node_modules', '.ultron', 'dist', '__pycache__', '.DS_Store']);
fs.cpSync(SKILL, path.join(root, 'skills', 'ccm'), { recursive: true, filter: (src) => !SKIP.has(path.basename(src)) });

const write = (rel, content) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof content === 'string' ? content : JSON.stringify(content, null, 2) + '\n'); };
const description = 'Claude Code Max: evidence-enforcing engineering harness. 100 routed domain playbooks (web, mobile, embedded, robotics, PCB, FPGA, PLC, CAD, vision, AI/RAG/LLM, data, security, cloud, games, finance, health, Arabic/RTL) with 1,000+ bug probes, executable feature contracts, real-browser QA, quality-gate Stop hook, red-green proof, mutation/flaky/bisect tools, token-saving hooks and tiered knowledge reads, secret/destructive/package guards, design subsystem.';

write('.claude-plugin/plugin.json', {
  name: 'ccm',
  displayName: 'Claude Code Max',
  version: pkg.version,
  description,
  author: { name: owner },
  license: 'MIT',
  keywords: ['engineering', 'testing', 'qa', 'security', 'hooks', 'debugging', 'embedded', 'mobile', 'arabic', 'rtl'],
  icon: './.claude-plugin/icon.png',
  // Hosts the harness itself reaches: package registries for slopsquatting checks. Informational, enforces nothing.
  network: { hosts: ['registry.npmjs.org', 'pypi.org'] },
});
fs.copyFileSync(path.join(SKILL, 'assets', 'icon.png'), path.join(root, '.claude-plugin', 'icon.png'));
write('.claude-plugin/marketplace.json', {
  name: 'ccm',
  owner: { name: owner },
  description: 'Claude Code Max plugin marketplace',
  plugins: [{ name: 'ccm', source: './', description, category: 'development' }],
});

const hook = (mode, timeout) => ({ type: 'command', command: `node "\${CLAUDE_PLUGIN_ROOT}/skills/ccm/kit/hook.mjs" ${mode} --plugin`, timeout });
write('hooks/hooks.json', {
  hooks: {
    SessionStart: [{ matcher: 'startup|resume|clear|compact', hooks: [hook('session', 15)] }],
    PreToolUse: [
      { matcher: 'Bash|PowerShell', hooks: [hook('pre-bash', 30)] },
      { matcher: 'Read|Edit|Write|MultiEdit|Grep|NotebookEdit', hooks: [hook('pre-file', 10)] },
    ],
    PostToolUse: [
      { matcher: 'Bash|PowerShell', hooks: [hook('post-bash', 15)] },
      { matcher: 'Edit|Write|MultiEdit', hooks: [hook('post-edit', 10)] },
      { matcher: 'Read', hooks: [hook('post-read', 5)] },
    ],
    PostToolUseFailure: [{ matcher: 'Bash|PowerShell', hooks: [hook('post-fail', 10)] }],
    PreCompact: [{ hooks: [hook('pre-compact', 10)] }],
    Stop: [{ hooks: [hook('stop', 180)] }],
  },
});

// Eval suite for `claude plugin eval` lives at the plugin root; results stay out of git.
// (When this skill already sits inside a built plugin, its suite is at <plugin>/evals.)
const evalSrc = [path.join(root, 'skills', 'ccm', 'evals'), path.join(SKILL, '..', '..', 'evals')].find((d) => fs.existsSync(path.join(d, 'README.md')));
if (evalSrc === path.join(root, 'skills', 'ccm', 'evals')) fs.renameSync(evalSrc, path.join(root, 'evals'));
else if (evalSrc) fs.cpSync(evalSrc, path.join(root, 'evals'), { recursive: true, filter: (s) => path.basename(s) !== 'results' });
if (evalSrc) write('.gitignore', 'evals/results/\n');
write('.github/workflows/selftest.yml', fs.readFileSync(path.join(SKILL, 'templates', 'ci', 'skill-selftest.yml'), 'utf8'));
for (const a of ['ultron-qa.md', 'ultron-reviewer.md', 'ultron-scout.md']) fs.copyFileSync(path.join(SKILL, 'agents', a), path.join(fs.mkdirSync(path.join(root, 'agents'), { recursive: true }) || path.join(root, 'agents'), a));

const K = '${CLAUDE_PLUGIN_ROOT}/skills/ccm/kit';
const cmd = (desc, body) => `---\ndescription: ${desc}\n---\n\n${body}\n`;
write('commands/status.md', cmd('Claude Code Max status of this project: features, last verdicts, git, next step', `Run \`node "${K}/status.mjs"\` in the project folder and show the output as is. If it lists UNVERIFIED features from a fresh clone, offer \`node "${K}/feat.mjs" verify --passed\`. Do nothing else.`));
write('commands/doctor.md', cmd('Which Claude Code Max checks can run on this machine (node, git, toolchains, browser, network, scanners)', `Run \`node "${K}/doctor.mjs"\` in the project folder. Summarize in two lines what will report NOT_RUN here and why; do not install anything.`));
write('commands/verify.md', cmd('Re-prove the project now: gate, every verified feature, smoke with browser', `In the project folder run, in order: \`node "${K}/gate.mjs" --fast\`, \`node "${K}/feat.mjs" verify --passed\` (skip if there is no features.json), \`node "${K}/smoke.mjs" --browser\`. Report each as PASS, FAIL or NOT_RUN(reason); NOT_RUN is never a pass. Do not edit code unless the user asks.`));
write('commands/route.md', cmd('Which Claude Code Max domain playbooks fit a task (web, mobile, embedded, games, AI apps, data, DevOps...)', `Run \`node "${K}/route.mjs" --task "$ARGUMENTS"\` in the project folder (no arguments: \`--list\`). Show the result as is, then read only the first MODULE.md it names before working on the task.`));
write('commands/probe.md', cmd('Which known traps of this project\'s domains are already in the code? File:line leads from each domain\'s failure catalog', `Run \`node "${K}/probe.mjs" $ARGUMENTS\` in the project folder (no arguments: the domains the repository uses; --task "<what you are doing>" to aim it; --changed for uncommitted files only; --all for every domain). For each high or medium lead, read the named lines and say whether it is a real problem, with the fix; drop false leads in one line. Change no code unless the user asks.`));
write('commands/mutate.md', cmd('Are the tests strong enough for the lines I changed? Plant small bugs and see which ones the tests miss', `Run \`node "${K}/mutate.mjs" $ARGUMENTS\` in the project folder (default: uncommitted changes; pass --base main for a branch). Show the verdict and every survivor. For each survivor propose the test that would kill it, or say why it is equivalent; do not edit source code unless the user asks.`));
write('commands/pr.md', cmd('Draft a pull-request body from the collected evidence', `Run \`node "${K}/pr.mjs"\` and show the generated body. Creating the PR is a separate step that needs the user's yes: \`gh pr create --body-file <file>\` locally; in cloud sessions, where \`gh pr\` is refused, the built-in GitHub tools or \`gh api repos/{owner}/{repo}/pulls -F body=@<file>\`.`));

write('LICENSE', `MIT License

Copyright (c) ${new Date().getUTCFullYear()} ${owner}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`);
write('README.md', `# Claude Code Max plugin ${pkg.version}

The Claude Code Max skill (\`ccm\`) packaged as a Claude Code plugin, so its guards work from the first message in every project, before any \`init\`.

| Layer | Where | What |
|---|---|---|
| Every project | plugin hooks | blocks reading secret files and printing secrets; asks before destructive, publish and deploy commands; checks packages before install; blocks foreground dev servers and lockfile reads; warns when an edit weakens tests or silences type/lint checks, and flags risky sinks (SQL built from strings, shell with user input, disabled TLS, raw HTML); warns when the same command keeps failing the same way; token economy: squeezed command output (full log kept outside the project), an outline instead of a whole large-file Read, state-only compaction summaries, a context-size notice for the user |
| Opted-in projects (features.json or .claude/ultron/) | plugin hooks | status at session start, logs in .ultron/, feature-integrity and quality-gate Stop checks |
| Projects that ran \`init.mjs\` | project hooks | the project's own copy takes over; the plugin hook steps aside (no double run) |

Nothing is written into a project that has not opted in. For the same 150k auto-compact cap that \`init\` writes, set \`CLAUDE_CODE_AUTO_COMPACT_WINDOW=150000\` in the environment (cloud: the environment's variables).

## Install
1. Put this folder in a git repository (it is both the marketplace and the plugin).
2. In Claude Code: \`/plugin marketplace add <owner>/<repo>\`, then \`/plugin install ccm@ccm\`.
3. Use it: \`/ccm:ccm\` (the skill), \`/ccm:status\`, \`/ccm:doctor\`, \`/ccm:verify\`, \`/ccm:route <task>\`, \`/ccm:probe\`, \`/ccm:mutate\`, \`/ccm:pr\`.

Domain depth: 100 playbooks, each with a probes.json of detectors, under \`skills/ccm/knowledge/domains/\` (index: \`INDEX.md\`), picked per task by \`route.mjs\`, never loaded whole.

Local try-out: \`claude --plugin-dir ./ccm-plugin\`. Validate: \`claude plugin validate ./ccm-plugin\`.

Generated by \`skills/ccm/scripts/build-plugin.mjs\`; edit the skill, not this folder.
`);

const count = (d) => fs.readdirSync(d, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? count(path.join(d, e.name)) : 1), 0);
const summary = { ok: true, root, version: pkg.version, files: count(root) };
if (args.includes('--json')) console.log(JSON.stringify(summary));
else console.log(`build-plugin: OK ${root} · ${summary.files} files · version ${pkg.version}\n  validate: claude plugin validate "${root}"`);
