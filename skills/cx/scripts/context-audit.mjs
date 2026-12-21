#!/usr/bin/env node
/**
 * Audits package footprint and estimates staged skill context without reading contents into output.
 * Estimates are character-based heuristics, not Claude's actual tokenizer or runtime accounting.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const value = (key, fallback) => {
  const i = argv.findIndex(x => x === `--${key}` || x.startsWith(`--${key}=`));
  if (i < 0) return fallback;
  const arg = argv[i];
  return arg.includes('=') ? arg.slice(arg.indexOf('=') + 1)
    : (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback);
};
const root = path.resolve(value('root', path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')));
const json = argv.includes('--json');
const maxFiles = Math.max(100, Math.min(100000, Number(value('max-files', '30000')) || 30000));
const maxBytes = Math.max(1_000_000, Math.min(500_000_000, Number(value('max-bytes', '100000000')) || 100_000_000));
const skip = new Set(['.git', 'node_modules', '.next', 'dist', 'build', 'coverage', '.cache', '.venv', 'venv', 'target', 'vendor', '.ultron']);
const rows = [];
let scanned = 0;
let scannedBytes = 0;
let skippedEntries = 0;
let truncated = false;
const tokenEstimate = bytes => Math.ceil(bytes / 3.5);

function walk(directory) {
  let entries;
  try { entries = fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)); }
  catch { return; }
  for (const entry of entries) {
    if (scanned >= maxFiles || scannedBytes >= maxBytes) { truncated = true; return; }
    if (entry.isSymbolicLink() || (entry.isDirectory() && skip.has(entry.name))) { skippedEntries++; continue; }
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) { walk(full); if (truncated) return; continue; }
    if (!entry.isFile()) continue;
    scanned++;
    if (!/\.(md|mdx|txt|mjs|js|json|ya?ml)$/i.test(entry.name) && !['SKILL.md', 'Dockerfile'].includes(entry.name)) continue;
    let stat;
    try { stat = fs.statSync(full); } catch { skippedEntries++; continue; }
    if (scannedBytes + stat.size > maxBytes) { truncated = true; return; }
    scannedBytes += stat.size;
    rows.push({ path: path.relative(root, full).split(path.sep).join('/'), bytes: stat.size, approxTokens: tokenEstimate(stat.size), ext: path.extname(full).toLowerCase() });
  }
}

if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
  console.error(`context-audit: invalid root ${root}`);
  process.exit(1);
}
walk(fs.realpathSync(root));
rows.sort((a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path));
const byExt = {};
const byArea = {};
for (const row of rows) {
  byExt[row.ext || '[no extension]'] = (byExt[row.ext || '[no extension]'] || 0) + row.bytes;
  const area = row.path.startsWith('knowledge/') ? 'deferred-knowledge'
    : row.path.startsWith('design/references/') ? 'deferred-design-references'
    : row.path.startsWith('design/playbooks/') ? 'deferred-design-playbooks'
    : row.path.startsWith('agents/') ? 'on-demand-agents'
    : row.path.startsWith('modes/') ? 'on-demand-modes'
    : row.path.startsWith('scripts/') || row.path.startsWith('kit/') ? 'on-demand-tools'
    : row.path === 'SKILL.md' ? 'activation-router'
    : row.path === 'design/DESIGN.md' ? 'design-router'
    : row.path === 'README.md' || row.path === 'CHANGELOG.md' || row.path === 'RESEARCH_NOTES.md' || row.path === 'VALIDATION.md' || row.path === 'PACKAGE.json' ? 'package-metadata'
    : row.path.startsWith('templates/') ? 'on-demand-templates'
    : row.path.startsWith('tests/') || row.path.startsWith('design/tests/') ? 'validation-assets'
    : 'other-deferred';
  byArea[area] = (byArea[area] || 0) + row.bytes;
}
const totalBytes = rows.reduce((sum, row) => sum + row.bytes, 0);
const get = p => rows.find(row => row.path === p)?.bytes ?? 0;
const metadataBytes = get('SKILL.md');
const designRouterBytes = get('design/DESIGN.md');
const report = {
  root: path.basename(root), filesScanned: scanned, textFiles: rows.length, skippedEntries,
  scanTruncated: truncated, totalBytes, approxTotalTokens: tokenEstimate(totalBytes),
  contextStages: {
    discoveryMetadata: {
      bytes: null,
      note: 'Claude Code loads the skill name/description metadata for discovery; exact runtime token count is not exposed by this audit.',
    },
    skillActivation: {
      rootSkillBytes: metadataBytes,
      approxTokens: tokenEstimate(metadataBytes),
      note: 'Approximation for the root SKILL.md body when the skill is activated; runtime overhead is excluded.',
    },
    interfaceTaskAdditionalRouter: {
      designSkillBytes: designRouterBytes,
      approxTokens: tokenEstimate(designRouterBytes),
      note: 'Additional design router only when interface-design work is relevant.',
    },
    deferredMaterial: {
      bytes: Math.max(0, totalBytes - metadataBytes - designRouterBytes),
      approxTokens: tokenEstimate(Math.max(0, totalBytes - metadataBytes - designRouterBytes)),
      note: 'Not automatically loaded as a whole; read only the specific file/section required by the task.',
    },
  },
  byAreaBytes: byArea,
  largestFiles: rows.slice(0, 20),
  byExtensionBytes: byExt,
  notes: [
    'All token figures are ceil(bytes / 3.5) estimates, not model-tokenizer counts.',
    'Package footprint is not the context loaded in a Claude Code turn.',
    'Cached prompt prefixes may reduce repeated processing cost but still occupy context-window capacity.',
    'The skill cannot control hidden system prompts, tool schemas, provider accounting, or actual runtime cache hits.',
  ],
};
if (json) process.stdout.write(JSON.stringify(report, null, 2) + '\n');
else {
  console.log(`Context footprint audit: ${report.root}`);
  console.log(`Package: ${rows.length} text-like files / ${scanned} scanned | ${totalBytes} bytes | ~${report.approxTotalTokens} estimated tokens`);
  console.log(`Root router: ${metadataBytes} bytes | ~${tokenEstimate(metadataBytes)} estimated tokens`);
  console.log(`Design router (only for UI tasks): ${designRouterBytes} bytes | ~${tokenEstimate(designRouterBytes)} estimated tokens`);
  console.log(`Deferred material: ${report.contextStages.deferredMaterial.bytes} bytes | ~${report.contextStages.deferredMaterial.approxTokens} estimated tokens`);
  console.log(`Scan capped: ${truncated ? 'yes' : 'no'}`);
  console.log('\nLargest files:');
  for (const row of report.largestFiles) console.log(`${String(row.approxTokens).padStart(7)} tok ~ ${String(row.bytes).padStart(8)} B  ${row.path}`);
  console.log('\nArea bytes:');
  for (const [area, bytes] of Object.entries(byArea).sort((a, b) => b[1] - a[1])) console.log(`${String(bytes).padStart(9)} B  ${area}`);
  console.log('\nImportant: ' + report.notes.join(' '));
}
