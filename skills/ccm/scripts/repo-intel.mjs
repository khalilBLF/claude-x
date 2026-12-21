#!/usr/bin/env node
// Read-only repository inventory. No file contents are read; symlinks and common generated dirs are skipped.
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const rootArg = args.find((x) => !x.startsWith('--')) || '.';
const root = path.resolve(rootArg);
const json = args.includes('--json');
const maxFilesArg = args.find((x) => x.startsWith('--max-files='));
const maxFiles = Math.max(100, Math.min(100000, Number(maxFilesArg?.split('=')[1]) || 25000));
const skip = new Set([
  '.git','node_modules','.next','dist','build','out','coverage','.turbo','.cache','.expo',
  '.venv','venv','__pycache__','.pytest_cache','.mypy_cache','.ruff_cache','target','vendor',
  'Pods','.gradle','.idea','.vscode','.ultron','.claude','.svelte-kit','.output'
]);
const extMap = new Map(Object.entries({
  '.js':'JavaScript','.jsx':'JavaScript/JSX','.mjs':'JavaScript','.cjs':'JavaScript',
  '.ts':'TypeScript','.tsx':'TypeScript/JSX','.py':'Python','.pyi':'Python',
  '.java':'Java','.kt':'Kotlin','.kts':'Kotlin','.go':'Go','.rs':'Rust',
  '.cs':'C#','.fs':'F#','.cpp':'C++','.cc':'C++','.c':'C','.h':'C/C++ header',
  '.hpp':'C++ header','.rb':'Ruby','.php':'PHP','.swift':'Swift','.dart':'Dart',
  '.vue':'Vue','.svelte':'Svelte','.html':'HTML','.css':'CSS','.scss':'SCSS',
  '.sql':'SQL','.sh':'Shell','.ps1':'PowerShell','.yml':'YAML','.yaml':'YAML',
  '.json':'JSON','.md':'Markdown','.mdx':'MDX','.toml':'TOML','.xml':'XML'
}));
const configs = new Set([
  'package.json','pnpm-workspace.yaml','pnpm-lock.yaml','yarn.lock','package-lock.json',
  'pyproject.toml','requirements.txt','Pipfile','poetry.lock','Cargo.toml','Cargo.lock',
  'go.mod','go.sum','pom.xml','build.gradle','build.gradle.kts','settings.gradle',
  'Gemfile','composer.json',' pubspec.yaml','Dockerfile','docker-compose.yml',
  'docker-compose.yaml','Makefile','justfile','vite.config.ts','vite.config.js',
  'next.config.js','next.config.mjs','next.config.ts','tsconfig.json','pytest.ini',
  'jest.config.js','vitest.config.ts','playwright.config.ts','webpack.config.js'
]);
const testsDir = /(^|\/)(__tests__|tests?|specs?)(\/|$)/i;
const entryNames = new Set(['main.ts','main.js','index.ts','index.js','app.ts','app.js','server.ts','server.js','main.py','app.py','manage.py','Program.cs','Main.java','main.go','main.rs','src-tauri/main.rs']);
const lang = new Map(), dirs = new Map(), foundConfigs = [], tests = [], entrypoints = [], docs = [], large = [];
let files = 0, bytes = 0, skipped = 0, truncated = false;
function walk(dir) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  entries.sort((a,b) => a.name.localeCompare(b.name));
  for (const ent of entries) {
    if (files >= maxFiles) { truncated = true; return; }
    if (ent.name.startsWith('.') && skip.has(ent.name)) { skipped++; continue; }
    if (skip.has(ent.name)) { skipped++; continue; }
    const full = path.join(dir, ent.name);
    if (ent.isSymbolicLink()) { skipped++; continue; }
    if (ent.isDirectory()) { walk(full); if (truncated) return; continue; }
    if (!ent.isFile()) continue;
    let st; try { st = fs.statSync(full); } catch { continue; }
    const rel = path.relative(root, full).split(path.sep).join('/');
    files++; bytes += st.size;
    const ext = path.extname(ent.name).toLowerCase();
    const label = extMap.get(ext) || (ent.name === 'Dockerfile' ? 'Dockerfile' : 'Other');
    lang.set(label, (lang.get(label)||0)+1);
    const dirName = path.dirname(rel) === '.' ? '(root)' : path.dirname(rel).split('/').slice(0,2).join('/');
    dirs.set(dirName, (dirs.get(dirName)||0)+1);
    if (configs.has(ent.name)) foundConfigs.push(rel);
    if (testsDir.test(rel) || /\.(test|spec)\.[^.]+$/.test(ent.name)) tests.push(rel);
    if (entryNames.has(ent.name) || /(^|\/)(src\/)?(main|app|server)\.(ts|tsx|js|jsx|py|go|rs)$/.test(rel)) entrypoints.push(rel);
    if (/^(README|CONTRIBUTING|ARCHITECTURE|AGENTS|CLAUDE)(\.|$)/i.test(ent.name) || /\.mdx?$/.test(ext)) docs.push(rel);
    if (st.size >= 1024*1024) large.push({path:rel,bytes:st.size});
  }
}
if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
  process.stderr.write(`repo-intel: not a directory: ${root}\n`); process.exit(1);
}
walk(root);
const sortMap = (m) => Object.fromEntries([...m.entries()].sort((a,b)=>b[1]-a[1] || a[0].localeCompare(b[0])));
const out = {
  root: path.basename(root), scannedFiles: files, totalBytes: bytes, skippedDirectoriesOrLinks: skipped,
  truncated, maxFiles, languages: sortMap(lang), topDirectories: Object.fromEntries([...dirs.entries()].sort((a,b)=>b[1]-a[1]).slice(0,30)),
  projectConfigs: foundConfigs.sort(), testFiles: tests.sort().slice(0,200), testFilesTruncated: tests.length>200,
  possibleEntrypoints: entrypoints.sort().slice(0,100), documentation: docs.sort().slice(0,100),
  largeFiles: large.sort((a,b)=>b.bytes-a.bytes).slice(0,30),
  limitations: ['Metadata-only inventory; source files were not parsed or executed.','Entrypoint and test detection is heuristic.','Generated, dependency, vendor, cache, and symlink directories are skipped.']
};
if (json) process.stdout.write(JSON.stringify(out,null,2)+'\n');
else {
  console.log(`Repository inventory: ${out.root}`);
  console.log(`Files: ${files}${truncated?' (TRUNCATED at configured cap)':''} | Size: ${(bytes/1024/1024).toFixed(2)} MiB | Skipped dirs/links: ${skipped}`);
  console.log('\nLanguages:'); for (const [k,v] of Object.entries(out.languages).slice(0,18)) console.log(`  ${k.padEnd(18)} ${v}`);
  console.log('\nProject configs:'); for (const x of out.projectConfigs.slice(0,50)) console.log(`  ${x}`);
  console.log('\nLikely entrypoints:'); for (const x of out.possibleEntrypoints.slice(0,30)) console.log(`  ${x}`);
  console.log(`\nTest files: ${tests.length}${out.testFilesTruncated?' (first 200 shown)':''}`); for (const x of out.testFiles.slice(0,30)) console.log(`  ${x}`);
  console.log('\nLargest files:'); for (const x of out.largeFiles.slice(0,15)) console.log(`  ${(x.bytes/1024/1024).toFixed(2)} MiB  ${x.path}`);
  console.log('\nLimitations: '+out.limitations.join(' '));
}
