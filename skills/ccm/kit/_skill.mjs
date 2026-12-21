// Locate files that live in the skill folder (not copied into projects), such as design/scripts/ud-check.mjs.
// Order: running from the skill itself, ULTRON_SKILL_DIR, the path init recorded in the project manifest,
// the plugin root, then the usual personal and synced skill folders.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const KIT = path.dirname(fileURLToPath(import.meta.url));

export function skillDirs(root = process.cwd()) {
  const out = [path.resolve(KIT, '..')];
  if (process.env.ULTRON_SKILL_DIR) out.push(path.resolve(process.env.ULTRON_SKILL_DIR));
  try { const m = JSON.parse(fs.readFileSync(path.join(root, '.claude', 'ultron', 'manifest.json'), 'utf8')); if (m.skillDir) out.push(m.skillDir); } catch {}
  if (process.env.CLAUDE_PLUGIN_ROOT) for (const n of ['ccm', 'cx', 'ultron-max']) out.push(path.join(process.env.CLAUDE_PLUGIN_ROOT, 'skills', n));
  const home = os.homedir();
  for (const n of ['ccm', 'cx', 'ultron-max']) out.push(path.join(home, '.claude', 'skills', n), path.join(root, '.claude', 'skills', n));
  try { for (const d of fs.readdirSync(path.join(home, '.claude', 'skills', 'synced'))) for (const n of ['ccm', 'cx', 'ultron-max']) out.push(path.join(home, '.claude', 'skills', 'synced', d, n)); } catch {}
  return [...new Set(out)];
}

export function findDesignTool(name, root = process.cwd()) {
  for (const d of skillDirs(root)) { const f = path.join(d, 'design', 'scripts', name); if (fs.existsSync(f)) return f; }
  return null;
}
