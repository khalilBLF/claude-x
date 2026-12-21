#!/usr/bin/env node
/**
 * Deterministic, bounded repository context retrieval (Node >=18, no dependencies).
 * Lexical locator only: it is not semantic search, a tokenizer, or a substitute for source review.
 * Refuses symlink traversal, skips known secret paths, redacts recognizable secret values,
 * and caps both the estimated-token budget and exact output characters.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { redactText, sensitivePath } from '../kit/_secrets.mjs';

const argv = process.argv.slice(2);
const value = (name, fallback) => {
  const i = argv.findIndex(x => x === `--${name}` || x.startsWith(`--${name}=`));
  if (i < 0) return fallback;
  const arg = argv[i];
  return arg.includes('=') ? arg.slice(arg.indexOf('=') + 1)
    : (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback);
};
const has = name => argv.includes(`--${name}`) || argv.some(x => x.startsWith(`--${name}=`));
const int = (v, min, max, fallback) => {
  const n = Number(v);
  return Number.isInteger(n) ? Math.max(min, Math.min(max, n)) : fallback;
};
const rootInput = path.resolve(value('root', '.'));
if (!fs.existsSync(rootInput) || !fs.statSync(rootInput).isDirectory()) {
  console.error(`context-pack: invalid root ${rootInput}`);
  process.exit(1);
}
const root = fs.realpathSync(rootInput);
const query = value('query', '').trim();
const explicit = [...new Set((value('files', '') || '').split(',').map(x => x.trim()).filter(Boolean))];
const lineSpec = value('lines', '');
const lineMatch = lineSpec.match(/^(\d+)(?:-(\d+))?$/);
if (lineSpec && (!lineMatch || Number(lineMatch[1]) < 1 || Number(lineMatch[2] || lineMatch[1]) < Number(lineMatch[1]))) {
  console.error('context-pack: --lines must be a positive range such as 20-45');
  process.exit(2);
}
const lineRange = lineMatch ? { start: Number(lineMatch[1]), end: Number(lineMatch[2] || lineMatch[1]) } : null;
const maxTokens = int(value('max-tokens', '2500'), 250, 30000, 2500);
const maxChars = int(value('max-chars', String(Math.min(12000, maxTokens * 3.5))), 1000, 150000, Math.min(12000, maxTokens * 3.5));
const maxFiles = int(value('max-files', '5000'), 50, 30000, 5000);
const maxScanBytes = int(value('max-scan-bytes', '30000000'), 1000000, 250000000, 30000000);
const maxFileBytes = int(value('max-file-bytes', '200000'), 1000, 2000000, 200000);
const maxHits = int(value('max-hits', '18'), 1, 120, 18);
const radius = int(value('radius', '2'), 0, 8, 2);
const json = has('json');
const includeDiff = has('diff');
const includeLockfiles = has('include-lockfiles');
const SKIP_DIRS = new Set([
  '.git', 'node_modules', '.next', 'dist', 'build', 'out', 'coverage', '.turbo', '.cache',
  '.expo', '.venv', 'venv', '__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache',
  'target', 'vendor', 'Pods', '.gradle', '.idea', '.vscode', '.ultron', '.claude',
  '.svelte-kit', '.output', '.angular', '.parcel-cache', '.yarn', '.pnpm-store',
]);
const LOCKFILES = new Set([
  'package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lockb',
  'bun.lock', 'Cargo.lock', 'poetry.lock', 'Pipfile.lock', 'uv.lock', 'composer.lock',
  'Gemfile.lock', 'go.sum', 'packages.lock.json',
]);
const TEXT_EXT = new Set([
  '.md', '.mdx', '.txt', '.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.py', '.pyi',
  '.java', '.kt', '.kts', '.go', '.rs', '.cs', '.fs', '.c', '.h', '.cc', '.cpp', '.hpp',
  '.rb', '.php', '.swift', '.dart', '.vue', '.svelte', '.html', '.css', '.scss', '.sass',
  '.less', '.sql', '.sh', '.ps1', '.yml', '.yaml', '.json', '.toml', '.xml', '.gradle',
  '.properties', '.proto', '.graphql', '.gql', '.prisma', '.tf', '.ini', '.cfg', '.conf',
]);
const STOP = new Set(['the','and','for','with','from','that','this','into','when','where','what','how','why','are','was','were','has','have','had','not','but','can','could','should','would','will','then','than','use','using','used','file','files','code','please','need','want','fix','make','add','remove','update']);
const terms = [...new Set((query.toLowerCase().match(/[a-z0-9_$.-]{2,}|[\u0600-\u06ff]{2,}/g) || []).filter(t => !STOP.has(t)))].slice(0, 24);
let scannedFiles = 0;
let scannedBytes = 0;
let skippedSensitive = 0;
let skippedLarge = 0;
let skippedLockfiles = 0;
let truncatedScan = false;
const candidates = [];

const tokenEstimate = s => Math.ceil(s.length / 3.5); // explicitly approximate; not provider tokenization.
const hash = s => createHash('sha256').update(s).digest('hex').slice(0, 12);
const inside = (base, target) => {
  const rel = path.relative(base, target);
  return rel === '' || (!rel.startsWith(`..${path.sep}`) && rel !== '..' && !path.isAbsolute(rel));
};
function addBlock(block, budget, out) {
  const safe = redactText(block);
  const cost = tokenEstimate(safe);
  if (cost > budget.left || budget.chars + safe.length > maxChars) return false;
  out.push(safe);
  budget.left -= cost;
  budget.used += cost;
  budget.chars += safe.length;
  return true;
}
function inspectExplicit(name) {
  scannedFiles++;
  const abs = path.resolve(root, name);
  if (!inside(root, abs) || abs === root) throw new Error(`Path escapes repository root: ${name}`);
  // Reject symlinks in every path component, not just the final file.
  const rel = path.relative(root, abs).split(path.sep).filter(Boolean);
  let cursor = root;
  for (const part of rel) {
    cursor = path.join(cursor, part);
    let st;
    try { st = fs.lstatSync(cursor); } catch { throw new Error(`File not found: ${name}`); }
    if (st.isSymbolicLink()) throw new Error(`Symlink path rejected: ${name}`);
  }
  const real = fs.realpathSync(abs);
  if (!inside(root, real)) throw new Error(`Resolved path escapes repository root: ${name}`);
  if (sensitivePath(real, root)) { skippedSensitive++; return null; }
  const st = fs.statSync(real);
  if (!st.isFile()) throw new Error(`Not a regular file: ${name}`);
  if (st.size > maxFileBytes) { skippedLarge++; return null; }
  if (scannedBytes + st.size > maxScanBytes) { truncatedScan = true; return null; }
  if (LOCKFILES.has(path.basename(real).toLowerCase()) && !includeLockfiles) { skippedLockfiles++; return null; }
  const ext = path.extname(real).toLowerCase();
  if (!TEXT_EXT.has(ext) && !['Dockerfile', 'Makefile'].includes(path.basename(real))) return null;
  const buf = fs.readFileSync(real);
  if (buf.includes(0)) return null;
  scannedBytes += buf.length;
  return { rel: path.relative(root, real).split(path.sep).join('/'), text: buf.toString('utf8'), bytes: buf.length };
}
function walk(dir) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)); }
  catch { return; }
  for (const entry of entries) {
    if (scannedFiles >= maxFiles || scannedBytes >= maxScanBytes) { truncatedScan = true; return; }
    if (entry.isSymbolicLink() || (entry.isDirectory() && SKIP_DIRS.has(entry.name))) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { walk(full); if (truncatedScan) return; continue; }
    if (!entry.isFile()) continue;
    scannedFiles++;
    if (sensitivePath(full, root)) { skippedSensitive++; continue; }
    const base = entry.name.toLowerCase();
    if (LOCKFILES.has(base) && !includeLockfiles) { skippedLockfiles++; continue; }
    const ext = path.extname(base).toLowerCase();
    if (!TEXT_EXT.has(ext) && !['dockerfile', 'makefile'].includes(base)) continue;
    let st;
    try { st = fs.statSync(full); } catch { continue; }
    if (st.size > maxFileBytes) { skippedLarge++; continue; }
    if (scannedBytes + st.size > maxScanBytes) { truncatedScan = true; return; }
    let buf;
    try { buf = fs.readFileSync(full); } catch { continue; }
    if (buf.includes(0)) continue;
    scannedBytes += buf.length;
    const text = buf.toString('utf8');
    const lines = text.split(/\r?\n/);
    let score = 0;
    const hits = [];
    for (let i = 0; i < lines.length; i++) {
      const low = lines[i].toLowerCase();
      const found = terms.filter(term => low.includes(term));
      if (!found.length) continue;
      score += found.length * (i < 80 ? 1.2 : 1);
      hits.push({ line: i + 1 });
    }
    if (hits.length) candidates.push({ rel: path.relative(root, full).split(path.sep).join('/'), text, lines, score, hits, bytes: st.size });
  }
}

if (query && terms.length === 0) {
  console.error('context-pack: query has no searchable terms after stop-word filtering');
  process.exit(2);
}
if (explicit.length > maxFiles) {
  console.error(`context-pack: ${explicit.length} explicit files exceeds --max-files ${maxFiles}`);
  process.exit(2);
}
if (!query && !explicit.length) {
  console.error('Usage: node scripts/context-pack.mjs --query "specific symbol or behavior" [--max-tokens 2500]');
  console.error('   or: node scripts/context-pack.mjs --files src/a.ts,src/b.ts [--lines 20-60] [--max-tokens 2500]');
  process.exit(2);
}
if (lineRange && !explicit.length) {
  console.error('context-pack: --lines is available only with --files');
  process.exit(2);
}

const budget = { left: maxTokens, used: 0, chars: 0 };
const blocks = [];
const header = `# Bounded context pack\nRoot: ${path.basename(root)}\nBudget: ${maxTokens} estimated tokens; hard output cap: ${maxChars} chars\nEstimator: ceil(characters / 3.5), not a model tokenizer\nRetrieval: ${query ? `lexical query: ${query}` : 'explicit file list'}\n`;
addBlock(header, budget, blocks);

if (explicit.length) {
  for (const name of explicit) {
    const file = inspectExplicit(name);
    if (!file) continue;
    const allLines = file.text.split(/\r?\n/);
    if (lineRange && lineRange.start > allLines.length) {
      addBlock(`\n## ${file.rel}\nRequested line ${lineRange.start} is beyond end of file (${allLines.length} lines).\n`, budget, blocks);
      continue;
    }
    const start = lineRange ? lineRange.start : 1;
    const end = lineRange ? Math.min(lineRange.end, allLines.length) : allLines.length;
    const excerpt = allLines.slice(start - 1, end).map((line, index) => `${start + index}: ${line}`).join('\n');
    const block = `\n## ${file.rel} (${file.bytes} bytes; lines ${start}-${end}; sha256:${hash(file.text)})\n${excerpt}\n`;
    if (!addBlock(block, budget, blocks)) {
      addBlock(`\n## OMITTED: ${file.rel}\nThe selected range exceeds the remaining budget; narrow --lines or raise --max-tokens.\n`, budget, blocks);
    }
  }
} else {
  walk(root);
  candidates.sort((a, b) => b.score - a.score || a.rel.localeCompare(b.rel));
  let emitted = 0;
  for (const candidate of candidates) {
    if (emitted >= maxHits || budget.left < 80 || budget.chars >= maxChars) break;
    const selected = new Set();
    for (const hit of candidate.hits) {
      for (let line = Math.max(1, hit.line - radius); line <= Math.min(candidate.lines.length, hit.line + radius); line++) selected.add(line);
    }
    const ranges = [];
    for (const line of [...selected].sort((a, b) => a - b)) {
      const last = ranges[ranges.length - 1];
      if (last && line <= last.end + 1) last.end = line;
      else ranges.push({ start: line, end: line });
    }
    const excerpt = ranges.map(range => candidate.lines.slice(range.start - 1, range.end)
      .map((line, index) => `${range.start + index}: ${line}`).join('\n')).join('\n…\n');
    const block = `\n## ${candidate.rel} (score ${candidate.score.toFixed(1)}; ${candidate.bytes} bytes; sha256:${hash(candidate.text)})\n${excerpt}\n`;
    if (addBlock(block, budget, blocks)) emitted++;
  }
  if (!emitted) addBlock('\nNo matching source excerpts fit the requested budget. Narrow the query or raise --max-tokens.\n', budget, blocks);
}

if (includeDiff) {
  const { spawnSync } = await import('node:child_process');
  const result = spawnSync('git', ['diff', '--no-ext-diff', '--unified=1', '--', '.'], {
    cwd: root, encoding: 'utf8', maxBuffer: 2 * 1024 * 1024, timeout: 15000,
  });
  const diff = result.status === 0 ? result.stdout : '';
  const filtered = diff.split(/\r?\n/).filter(line => !/^diff --git|^index |^--- |^\+\+\+ |^\\ No newline/.test(line)).join('\n');
  addBlock(filtered.trim() ? `\n## Tracked working-tree diff (unified=1)\n${filtered}\n`
    : '\n## Tracked working-tree diff\nNo tracked diff found or git unavailable. Untracked and staged files are not included.\n', budget, blocks);
}

const body = blocks.join('\n');
const summary = {
  root: path.basename(root), query: query || null, explicitFiles: explicit,
  scannedFiles, scannedBytes, matchedFiles: candidates.length,
  skippedSensitive, skippedLarge, skippedLockfiles, scanTruncated: truncatedScan,
  estimatedTokens: tokenEstimate(body), outputChars: body.length,
  requestedBudget: maxTokens, hardMaxChars: maxChars,
  budgetHeuristic: 'ceil(characters / 3.5); actual tokenizer and tool-wrapper overhead differ',
  sha256: hash(body),
};
if (json) process.stdout.write(JSON.stringify({ summary, context: body }, null, 2) + '\n');
else {
  process.stdout.write(body);
  process.stdout.write(`\n---\nContext pack: ~${summary.estimatedTokens}/${maxTokens} estimated tokens; ${body.length}/${maxChars} UTF-16 code units; scanned ${scannedFiles} files/${scannedBytes} bytes; ${candidates.length} matches; sensitive ${skippedSensitive}; lockfiles skipped ${skippedLockfiles}${truncatedScan ? '; scan capped' : ''}\n`);
}
