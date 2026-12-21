/**
 * Resolve an optional dependency (playwright, axe-core) without installing anything.
 * Order: the consuming project (cwd), ULTRON_MODULES_DIR, NODE_PATH entries, the global npm root.
 * Skill scripts live outside the project's node_modules, so a bare import would miss local installs.
 */
import { createRequire } from 'node:module';
import { delimiter, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

let globalRoot;
function npmGlobalRoot() {
  if (globalRoot !== undefined) return globalRoot;
  try {
    globalRoot = execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['root', '-g'], { encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'ignore'], shell: process.platform === 'win32' }).trim() || null;
  } catch { globalRoot = null; }
  return globalRoot;
}

export function moduleBases() {
  const bases = [resolve(process.cwd(), '__ud_resolve__.cjs')];
  for (const dir of [process.env.ULTRON_MODULES_DIR, ...(process.env.NODE_PATH || '').split(delimiter)]) {
    if (dir && dir.trim()) bases.push(join(resolve(dir.trim()), '__ud_resolve__.cjs'));
  }
  const g = npmGlobalRoot();
  if (g) bases.push(join(g, '__ud_resolve__.cjs'));
  return [...new Set(bases)];
}

/** Return the first module that loads from the first base that has it, or null. */
export function requireFirst(names) {
  for (const base of moduleBases()) {
    const req = createRequire(base);
    for (const name of names) {
      try { return req(name); } catch { /* try the next candidate */ }
    }
  }
  return null;
}
