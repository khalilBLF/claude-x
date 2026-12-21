#!/usr/bin/env node
// Migration safety check: flags destructive, locking or deploy-breaking schema changes before they reach a database.
// Usage: node dbcheck.mjs [dir] [--all] [--base <ref>] [--files a.sql,b.py] [--postgres|--mysql|--sqlite] [--json]
//   default: migrations added or changed versus the base branch (merge-base) plus uncommitted ones; --all: every migration
// Finds: Prisma (prisma/migrations/*/migration.sql), Drizzle (drizzle/**.sql), Supabase (supabase/migrations/*.sql),
// generic migrations/**/*.sql and db/migrate/*.sql, Alembic (alembic|migrations/versions/*.py), Django (*/migrations/0*.py).
// Rules (FAIL unless suppressed): DROP TABLE, DROP COLUMN, TRUNCATE, DELETE/UPDATE without WHERE, Django RemoveField/DeleteModel,
//   Alembic drop_table/drop_column.
// WARN: column type changes, SET NOT NULL or NOT NULL columns without DEFAULT, renames (break old code during deploy:
//   expand/contract), Postgres CREATE INDEX without CONCURRENTLY on existing tables, enum value removal, empty Alembic downgrade().
// Suppress a reviewed line with a comment on it or the line above: `-- ultron-ignore destructive: data moved in 0042` (SQL) or
// `# ultron-ignore destructive: ...` (Python). Every FAIL needs a backup and rollback note in DECISIONS.md before it ships.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, findRoot, walk, gitShort, runSync, readPkg, ultronDir, relPath, writeState, PASS, FAIL, NOT_RUN, verdict, fmtVerdict } from './_lib.mjs';

const a = parseArgs(process.argv.slice(2), ['all', 'json', 'postgres', 'mysql', 'sqlite']);
const root = path.resolve(a._[0] || findRoot());
const say = (s) => { if (!a.json) console.log(s); };

const IS_MIGRATION = (rel) => /(^|\/)prisma\/migrations\/[^/]+\/migration\.sql$/.test(rel)
  || /(^|\/)(drizzle|supabase\/migrations|migrations|db\/migrate|database\/migrations)\/.*\.sql$/i.test(rel)
  || /(^|\/)(alembic|migrations)\/versions\/[^/]+\.py$/.test(rel)
  || /(^|\/)[\w-]+\/migrations\/\d{4}_[\w]+\.py$/.test(rel);

function dialect() {
  if (a.postgres) return 'postgres'; if (a.mysql) return 'mysql'; if (a.sqlite) return 'sqlite';
  const schema = ['prisma/schema.prisma', 'schema.prisma'].map((f) => path.join(root, f)).find((f) => fs.existsSync(f));
  if (schema) { const m = fs.readFileSync(schema, 'utf8').match(/provider\s*=\s*"(postgresql|mysql|sqlite|sqlserver|cockroachdb)"/); if (m) return m[1] === 'postgresql' || m[1] === 'cockroachdb' ? 'postgres' : m[1]; }
  const pkg = readPkg(root) || {}; const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  if (deps.pg || deps.postgres || deps['@neondatabase/serverless'] || fs.existsSync(path.join(root, 'supabase'))) return 'postgres';
  if (deps.mysql2) return 'mysql';
  if (deps['better-sqlite3'] || deps['@libsql/client']) return 'sqlite';
  return 'unknown';
}

function candidates() {
  if (a.files) return String(a.files).split(',').filter(Boolean).map((f) => f.trim());
  const all = []; walk(root, (abs, rel) => { if (/\.(sql|py)$/.test(rel) && IS_MIGRATION(rel)) all.push(rel); });
  all.sort();
  if (a.all || !fs.existsSync(path.join(root, '.git'))) return all;
  const base = a.base || gitShort(root, ['merge-base', 'HEAD', gitShort(root, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']) || 'main']) || gitShort(root, ['merge-base', 'HEAD', 'master']);
  const changed = new Set();
  if (base) for (const l of runSync('git', ['diff', '--name-only', '--diff-filter=AM', base], { cwd: root }).stdout.split('\n')) if (l) changed.add(l);
  for (const l of runSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: root }).stdout.split('\n')) { const f = l.slice(3).trim(); if (f) changed.add(f.replace(/^"|"$/g, '')); }
  const picked = all.filter((f) => changed.has(f));
  return picked.length || base ? picked : all;
}

const strip = (sql) => sql.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
function suppressed(lines, i, rule) {
  const re = new RegExp(`ultron-ignore\\s+(${rule}|all)\\b\\s*:\\s*\\S`, 'i');
  return re.test(lines[i] || '') || re.test(lines[i - 1] || '');
}

function checkSql(rel, text, db, findings) {
  const lines = strip(text).split('\n');
  const created = new Set([...text.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`]?(?:\w+["`]?\.["`]?)?(\w+)/gi)].map((m) => m[1].toLowerCase()));
  // statement-level view for multi-line statements; map each statement back to its first line
  let buf = ''; let start = 0;
  const flush = (endLine) => {
    const st = buf.replace(/--[^\n]*/g, ' ').replace(/\s+/g, ' ').trim(); const line = start;
    buf = '';
    if (!st) return;
    const add = (level, rule, msg, fix) => { if (!suppressed(lines, line, rule)) findings.push({ level, rule, file: rel, line: line + 1, statement: st.slice(0, 160), message: msg, fix }); };
    const table = (st.match(/^(?:ALTER|DROP|TRUNCATE)\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?["`]?(?:\w+["`]?\.["`]?)?(\w+)/i) || [])[1];
    if (/^DROP\s+TABLE\b/i.test(st)) add('FAIL', 'destructive', `drops table ${table || ''}: all its data is lost`, 'Keep the table until no code reads it (expand/contract), back it up, document the rollback.');
    if (/\bDROP\s+COLUMN\b/i.test(st) || /^ALTER\s+TABLE\b.*\bDROP\s+(?!CONSTRAINT|INDEX|DEFAULT|NOT\s+NULL|FOREIGN|PRIMARY|CHECK)["`]?\w+["`]?\s*(,|;|$)/i.test(st)) add('FAIL', 'destructive', `drops a column of ${table || 'a table'}: its data is lost and running code that reads it breaks`, 'Stop reading the column in one deploy, drop it in a later one, after a backup.');
    if (/^TRUNCATE\b/i.test(st)) add('FAIL', 'destructive', 'TRUNCATE deletes every row', 'Move data changes to a reviewed script with a backup.');
    if (/^DELETE\s+FROM\b/i.test(st) && !/\bWHERE\b/i.test(st)) add('FAIL', 'destructive', 'DELETE without WHERE deletes every row', 'Add a WHERE clause or move it to a reviewed data script.');
    if (/^UPDATE\s+\S+\s+SET\b/i.test(st) && !/\bWHERE\b/i.test(st)) add('WARN', 'mass-update', 'UPDATE without WHERE rewrites every row (long lock on big tables)', 'Batch it, or confirm it is a backfill on a small table.');
    if (/\bALTER\s+COLUMN\s+\S+\s+(SET\s+DATA\s+)?TYPE\b/i.test(st) || /\bMODIFY\s+(COLUMN\s+)?\S+\s+\w+/i.test(st) || /\bCHANGE\s+(COLUMN\s+)?\S+\s+\S+\s+\w+/i.test(st)) add('WARN', 'type-change', 'changes a column type: may rewrite the table under lock or truncate values', 'Add a new column, backfill, switch reads, drop the old one later.');
    if (/\bALTER\s+COLUMN\s+\S+\s+SET\s+NOT\s+NULL\b/i.test(st)) add('WARN', 'not-null', 'SET NOT NULL fails if any row is NULL and scans the table', 'Backfill first; on Postgres add a NOT VALID check constraint, validate it, then set NOT NULL.');
    if (/\bADD\s+(COLUMN\s+)?["`]?\w+["`]?\s+[\w()]+(\s+\w+)*\s+NOT\s+NULL\b/i.test(st) && !/\bDEFAULT\b/i.test(st) && !(table && created.has(table.toLowerCase()))) add('WARN', 'not-null', 'adds a NOT NULL column without DEFAULT: fails on a table with rows', 'Add it nullable or with a DEFAULT, backfill, then tighten.');
    if (/\bRENAME\s+(COLUMN\s+)?["`]?\w+["`]?\s+TO\b/i.test(st) || /^ALTER\s+TABLE\s+\S+\s+RENAME\s+TO\b/i.test(st)) add('WARN', 'rename', 'renames a column or table: the previous release still running during deploy breaks', 'Expand/contract: add the new name, dual-write, switch reads, remove the old name later.');
    if (db === 'postgres' && /^CREATE\s+(UNIQUE\s+)?INDEX\b/i.test(st) && !/\bCONCURRENTLY\b/i.test(st)) { const on = (st.match(/\bON\s+(?:ONLY\s+)?["`]?(?:\w+["`]?\.["`]?)?(\w+)/i) || [])[1]; if (on && !created.has(on.toLowerCase())) add('WARN', 'index-lock', `CREATE INDEX on existing table ${on} blocks writes while it builds`, 'Use CREATE INDEX CONCURRENTLY (outside a transaction) for large tables.'); }
    if (/^ALTER\s+TYPE\b.*\bDROP\s+VALUE\b/i.test(st) || /^DROP\s+TYPE\b/i.test(st)) add('WARN', 'enum', 'removes an enum type or value that existing rows or code may use', 'Migrate the rows first and keep the value until no code writes it.');
    void endLine;
  };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!buf.replace(/--[^\n]*/g, '').trim()) { start = i; if (/^\s*(--.*)?$/.test(l)) { buf += l + '\n'; continue; } }
    buf += l + '\n';
    if (/;\s*(--.*)?$/.test(l)) flush(i);
  }
  flush(lines.length - 1);
}

function checkPython(rel, text, findings) {
  const lines = text.split('\n');
  const add = (i, level, rule, msg, fix) => { if (!suppressed(lines, i, rule)) findings.push({ level, rule, file: rel, line: i + 1, statement: lines[i].trim().slice(0, 160), message: msg, fix }); };
  lines.forEach((l, i) => {
    if (/^\s*#/.test(l)) return;
    if (/\bop\.drop_table\(|migrations\.DeleteModel\(/.test(l) && !inDowngrade(lines, i)) add(i, 'FAIL', 'destructive', 'drops a table: all its data is lost', 'Expand/contract, back up, document the rollback.');
    if (/\bop\.drop_column\(|migrations\.RemoveField\(/.test(l) && !inDowngrade(lines, i)) add(i, 'FAIL', 'destructive', 'drops a column: data lost, running code breaks', 'Stop reading it first; drop in a later release after a backup.');
    if (/\bop\.alter_column\(.*\btype_\s*=|migrations\.AlterField\(/.test(l) && !inDowngrade(lines, i)) add(i, 'WARN', 'type-change', 'alters a column (type or constraints): check locking and data conversion', 'New column, backfill, switch, drop later.');
    if (/\bop\.alter_column\(.*nullable\s*=\s*False/.test(l) && !inDowngrade(lines, i)) add(i, 'WARN', 'not-null', 'makes a column NOT NULL: fails if rows are NULL', 'Backfill first.');
    if (/migrations\.RenameField\(|migrations\.RenameModel\(|\bop\.rename_table\(|new_column_name\s*=/.test(l) && !inDowngrade(lines, i)) add(i, 'WARN', 'rename', 'renames a column or table: the previous release breaks during deploy', 'Expand/contract.');
    if (/migrations\.RunSQL\(|\bop\.execute\(/.test(l)) add(i, 'INFO', 'raw-sql', 'raw SQL in a migration: review it by hand', 'Run dbcheck on the SQL text if it is long.');
  });
  const down = text.match(/def\s+downgrade\s*\([^)]*\)\s*(->\s*None\s*)?:\s*\n((?:\s+.*\n?)*)/);
  if (down && /^\s*(pass|\.\.\.)?\s*$/.test(down[2].split('\n').filter((l) => l.trim() && !/^\s*#/.test(l)).join('\n'))) add(lines.findIndex((l) => /def\s+downgrade/.test(l)), 'WARN', 'no-rollback', 'downgrade() is empty: no automatic rollback', 'Write the downgrade or document the restore path in DECISIONS.md.');
}
function inDowngrade(lines, i) { for (let j = i; j >= 0; j--) { if (/^def\s+upgrade\b/.test(lines[j])) return false; if (/^def\s+downgrade\b/.test(lines[j])) return true; } return false; }

const db = dialect();
const files = candidates();
if (!files.length) {
  const v = verdict(NOT_RUN, 'not_applicable', a.all ? 'no migration files found' : 'no new or changed migrations versus the base branch (use --all to check every migration)');
  if (a.json) console.log(JSON.stringify({ verdict: v, files: [] })); else say(`dbcheck: ${fmtVerdict(v)} · ${v.detail}`);
  process.exit(2);
}
const findings = [];
for (const rel of files) {
  const abs = path.join(root, rel); if (!fs.existsSync(abs)) continue;
  const text = fs.readFileSync(abs, 'utf8');
  if (rel.endsWith('.sql')) checkSql(rel, text, db, findings); else checkPython(rel, text, findings);
}
const fails = findings.filter((f) => f.level === 'FAIL'); const warns = findings.filter((f) => f.level === 'WARN');
const v = fails.length ? verdict(FAIL, null, `${fails.length} destructive change(s): back up, document the rollback, or suppress with a reason`) : verdict(PASS, null, `${files.length} migration file(s), ${warns.length} warning(s)`);
const report = { at: new Date().toISOString(), dialect: db, files, findings, verdict: v };
fs.writeFileSync(path.join(ultronDir(root, 'reports'), 'dbcheck.json'), JSON.stringify(report, null, 1));
writeState(root, { lastDbcheck: { at: report.at, verdict: v } });
if (a.json) console.log(JSON.stringify(report));
else {
  say(`dbcheck · ${files.length} migration file(s) · dialect ${db}`);
  for (const f of findings) say(`${f.level.padEnd(4)} ${f.rule.padEnd(11)} ${f.file}:${f.line} ${f.message}\n       ${f.statement}\n       fix: ${f.fix}`);
  say(`dbcheck: ${fmtVerdict(v)} · ${v.detail}`);
}
process.exit(v.state === PASS ? 0 : 1);
