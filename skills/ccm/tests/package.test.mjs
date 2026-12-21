// Package-level regression tests: upload validity, router wiring, new tools, installer agent policy.
// Run: node --test tests/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const node = (args, opts = {}) => spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 120_000, ...opts });
const copySkill = () => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ultron-pkg-')), 'ccm');
  fs.cpSync(SKILL, dir, { recursive: true, filter: (src) => !/[\\/](node_modules|\.git)([\\/]|$)/.test(src) });
  return dir;
};

test('validate-skill passes on this package (upload rules, references, versions, checksums)', () => {
  const r = node([path.join(SKILL, 'scripts', 'validate-skill.mjs'), SKILL, '--json']);
  const report = JSON.parse(r.stdout);
  assert.equal(report.state, 'PASS', report.problems.join('\n'));
  assert.equal(r.status, 0);
});

test('validate-skill rejects a nested SKILL.md, a forbidden frontmatter key and an oversized description', () => {
  const dir = copySkill();
  fs.writeFileSync(path.join(dir, 'design', 'SKILL.md'), '---\nname: x\ndescription: y\n---\n');
  const skillFile = path.join(dir, 'SKILL.md');
  const text = fs.readFileSync(skillFile, 'utf8');
  fs.writeFileSync(skillFile, text.replace(/^description: .*$/m, `description: ${'Use when building. '.repeat(70)}`).replace(/^metadata:/m, 'hooks: {}\nmetadata:'));
  const r = node([path.join(dir, 'scripts', 'validate-skill.mjs'), dir, '--json']);
  const report = JSON.parse(r.stdout);
  assert.equal(r.status, 1);
  const all = report.problems.join('\n');
  assert.match(all, /2 SKILL\.md files/);
  assert.match(all, /"hooks" is rejected/);
  assert.match(all, /upload limit is 1024/);
});

test('validate-skill catches a broken skill-relative reference and a version drift', () => {
  const dir = copySkill();
  fs.appendFileSync(path.join(dir, 'modes', 'fix.md'), '\nSee `knowledge/does-not-exist.md`.\n');
  const lib = path.join(dir, 'kit', '_lib.mjs');
  fs.writeFileSync(lib, fs.readFileSync(lib, 'utf8').replace(/KIT_VERSION = '[^']+'/, "KIT_VERSION = '0.0.1'"));
  const r = node([path.join(dir, 'scripts', 'validate-skill.mjs'), dir, '--json']);
  const all = JSON.parse(r.stdout).problems.join('\n');
  assert.match(all, /names a missing file: knowledge\/does-not-exist\.md/);
  assert.match(all, /KIT_VERSION 0\.0\.1/);
});

test('every design playbook is routed from DESIGN.md and carries a matching title', () => {
  const router = fs.readFileSync(path.join(SKILL, 'design', 'DESIGN.md'), 'utf8');
  assert.doesNotMatch(router.split('\n')[0], /^---/);
  for (const f of fs.readdirSync(path.join(SKILL, 'design', 'playbooks'))) {
    assert.ok(router.includes(`playbooks/${f}`), `${f} not routed`);
    assert.match(fs.readFileSync(path.join(SKILL, 'design', 'playbooks', f), 'utf8'), /^# \S/);
  }
  const motion = fs.readFileSync(path.join(SKILL, 'design', 'playbooks', 'interaction-contracts-and-motion.md'), 'utf8');
  assert.match(motion, /## 8\. Motion and animation/, 'motion guidance must live with interaction contracts');
  const a11y = fs.readFileSync(path.join(SKILL, 'design', 'playbooks', 'accessibility-engineering.md'), 'utf8');
  assert.doesNotMatch(a11y, /## 8\. Motion/);
});

test('doctor reports capabilities as JSON without changing anything', () => {
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'ultron-doc-'));
  fs.writeFileSync(path.join(proj, 'package.json'), '{"name":"d"}');
  const r = node([path.join(SKILL, 'kit', 'doctor.mjs'), proj, '--json', '--no-browser', '--no-network']);
  const report = JSON.parse(r.stdout);
  const nodeRow = report.checks.find((c) => c.name === 'node');
  assert.equal(nodeRow.state, 'PASS');
  assert.ok([0, 2].includes(r.status), r.stdout);
  assert.deepEqual(fs.readdirSync(proj), ['package.json']);
});

test('init installs the three core subagents by default, all eleven with --all-agents, and rejects unknown flags', () => {
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'ultron-init-'));
  fs.writeFileSync(path.join(proj, 'package.json'), '{"name":"i"}');
  const bad = node([path.join(SKILL, 'scripts', 'init.mjs'), proj, '--all-agent']);
  assert.equal(bad.status, 2);
  assert.equal(fs.existsSync(path.join(proj, '.claude')), false);
  const r1 = node([path.join(SKILL, 'scripts', 'init.mjs'), proj, '--no-hooks']);
  assert.equal(r1.status, 0, r1.stdout + r1.stderr);
  assert.deepEqual(fs.readdirSync(path.join(proj, '.claude', 'agents')).sort(), ['ultron-qa.md', 'ultron-reviewer.md', 'ultron-scout.md']);
  const r2 = node([path.join(SKILL, 'scripts', 'init.mjs'), proj, '--no-hooks', '--update', '--all-agents']);
  assert.equal(r2.status, 0, r2.stdout + r2.stderr);
  assert.equal(fs.readdirSync(path.join(proj, '.claude', 'agents')).length, fs.readdirSync(path.join(SKILL, 'agents')).length);
  assert.ok(fs.existsSync(path.join(proj, '.claude', 'ultron', 'doctor.mjs')));
});
