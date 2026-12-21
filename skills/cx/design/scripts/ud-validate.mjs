#!/usr/bin/env node
/** Dependency-free internal package consistency and syntax validator. */
import { readdir, readFile, stat } from 'node:fs/promises';
import { resolve, dirname, extname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const problems = [];
const required = [
  'DESIGN.md', 'README.md',
  'playbooks/brief-and-design-routing.md', 'playbooks/reference-research.md',
  'playbooks/art-direction-and-prototyping.md', 'playbooks/usability-and-reference-intelligence.md',
  'playbooks/information-architecture-and-content.md', 'playbooks/design-system-engineering.md',
  'playbooks/surface-patterns-and-visual-quality.md', 'playbooks/interaction-contracts-and-motion.md',
  'playbooks/rtl-and-multilingual-engineering.md', 'playbooks/accessibility-engineering.md',
  'playbooks/component-contracts.md', 'playbooks/implementation-workflow.md',
  'playbooks/visual-quality-and-verification.md', 'playbooks/anti-generic-art-direction.md',
  'references/ADAPTIVE_DESIGN_STRATEGY.md', 'references/REFERENCE_LIBRARY.md',
  'references/REFERENCE_ANALYSIS_CARDS.md', 'references/REFERENCE_CASE_STUDIES.md',
  'references/VISUAL_FOUNDATIONS.md', 'references/UX_PATTERNS.md',
  'references/RTL_CHECKLIST.md', 'references/TYPE_RESOURCES.md',
  'references/QA_MATRIX.md', 'references/COMPONENT_CONTRACTS.md',
  'references/USABILITY_RESEARCH_PLAYBOOK.md', 'references/TOKEN_INTEROPERABILITY.md',
  'references/EXPERIMENTS_AND_METRICS.md', 'scripts/ud-check.mjs', 'scripts/ud-axe.mjs',
  'scripts/ud-flows.mjs', 'scripts/ud-validate.mjs', 'scripts/lib/static-server.mjs', 'scripts/lib/generic-tells.mjs',
  'scripts/lib/browser.mjs', 'scripts/lib/static-html.mjs', 'scripts/lib/resolve-module.mjs',
  'scripts/README.md', 'testing/README.md', 'testing/fixtures/flows.sample.json',
  'testing/fixtures/smoke.html', 'tests/tooling.test.mjs', 'tests/generic-tells.test.mjs', 'tests/static-checks.test.mjs', 'tests/index.js',
];

async function walk(directory) {
  const result = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const full = resolve(directory, entry.name);
    if (entry.isDirectory()) result.push(...await walk(full));
    else result.push(full);
  }
  return result;
}

for (const file of required) {
  try { if (!(await stat(resolve(root, file))).isFile()) problems.push(`Required path is not a file: ${file}`); }
  catch { problems.push(`Missing required file: ${file}`); }
}

const files = await walk(root);
const markdownFiles = files.filter(file => extname(file).toLowerCase() === '.md');
let checkedLinks = 0;
for (const file of markdownFiles) {
  const source = await readFile(file, 'utf8');
  const pattern = /\[[^\]]*\]\(([^)]+)\)/g;
  for (const match of source.matchAll(pattern)) {
    const raw = match[1].trim().split(/\s+"/)[0].replace(/^<|>$/g, '');
    if (!raw || /^(https?:|mailto:|tel:|#|data:)/i.test(raw)) continue;
    const target = raw.split('#')[0].split('?')[0];
    if (!target) continue;
    checkedLinks += 1;
    try {
      await stat(resolve(dirname(file), decodeURIComponent(target)));
    } catch {
      problems.push(`Broken relative Markdown link: ${relative(root, file).split(sep).join('/')} → ${raw}`);
    }
  }
}

const router = await readFile(resolve(root, 'DESIGN.md'), 'utf8').catch(() => '');
let routedGuides = 0;
for (const match of router.matchAll(/`((?:playbooks|references|scripts|testing)\/[A-Za-z0-9_.\/-]+\.(?:md|mjs))`/g)) {
  routedGuides += 1;
  try { await stat(resolve(root, match[1])); }
  catch { problems.push(`DESIGN.md references a missing file: ${match[1]}`); }
}
for (const match of router.matchAll(/`([A-Z][A-Z_]+\.md)`/g)) {
  if (match[1] === "SKILL.md") continue;
  routedGuides += 1;
  try { await stat(resolve(root, 'references', match[1])); }
  catch { problems.push(`DESIGN.md names a missing reference: references/${match[1]}`); }
}
const playbooks = (await readdir(resolve(root, 'playbooks'))).filter(name => name.endsWith('.md'));
for (const name of playbooks) {
  if (!router.includes(`playbooks/${name}`)) problems.push(`Playbook is not routed from DESIGN.md: playbooks/${name}`);
  const body = await readFile(resolve(root, 'playbooks', name), 'utf8');
  if (!/^# \S/.test(body)) problems.push(`Playbook lacks a title: playbooks/${name}`);
}
if (/^---\s*$/m.test(router.split('\n')[0] || '')) problems.push('DESIGN.md must not carry skill frontmatter (one SKILL.md per package).');
const nested = files.filter(file => /(^|[\\/])SKILL\.md$/i.test(file));
if (nested.length) problems.push(`A nested SKILL.md breaks skill upload: ${nested.map(file => relative(root, file)).join(', ')}`);
const readme = await readFile(resolve(root, 'README.md'), 'utf8').catch(() => '');
let pkgVersion = '';
try { pkgVersion = JSON.parse(await readFile(resolve(root, '..', 'PACKAGE.json'), 'utf8')).version || ''; } catch { /* standalone use */ }
if (pkgVersion && !readme.includes(pkgVersion)) problems.push(`README does not identify package version ${pkgVersion}.`);

for (const file of files.filter(file => extname(file) === '.json')) {
  try { JSON.parse(await readFile(file, 'utf8')); }
  catch (error) { problems.push(`Invalid JSON: ${relative(root, file)} — ${error.message}`); }
}

const jsFiles = files.filter(file => ['.mjs', '.js'].includes(extname(file)));
for (const file of jsFiles) {
  const check = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (check.status !== 0) problems.push(`JavaScript syntax error: ${relative(root, file)} — ${(check.stderr || check.stdout).trim()}`);
}

console.log('ULTIMATE DESIGN — PACKAGE VALIDATION');
console.log(`Required files: ${required.length} | Routed paths checked: ${routedGuides} | Markdown links checked: ${checkedLinks} | JSON files: ${files.filter(file => extname(file) === '.json').length} | JavaScript files syntax-checked: ${jsFiles.length}`);
if (problems.length) {
  console.error(`FAIL — ${problems.length} issue(s):`);
  for (const problem of problems) console.error(`- ${problem}`);
  process.exitCode = 1;
} else {
  console.log('PASS — required structure, relative Markdown links, version markers, JSON, and JavaScript syntax are consistent.');
}
