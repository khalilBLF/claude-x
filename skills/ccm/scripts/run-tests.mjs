#!/usr/bin/env node
// Cross-platform test runner: node --test with explicit file lists (no shell globbing, same on Node 20+ and Windows).
// Usage: node scripts/run-tests.mjs [tests | design/tests | all]   (default: all)
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const which = process.argv[2] || 'all';
const dirs = which === 'all' ? ['tests', 'design/tests'] : [which];
const files = dirs.flatMap((d) => { const abs = path.join(SKILL, d); return fs.existsSync(abs) ? fs.readdirSync(abs).filter((f) => /\.test\.m?js$/.test(f)).sort().map((f) => path.join(abs, f)) : []; });
if (!files.length) { console.error(`run-tests: no test files in ${dirs.join(', ')}`); process.exit(2); }
const r = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit', cwd: SKILL });
process.exit(r.status === null ? 1 : r.status);
