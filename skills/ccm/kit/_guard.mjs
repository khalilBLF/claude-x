// Command and file-access classification for the PreToolUse hooks. Pure functions: easy to test, no side effects.
// Returns { decision: 'allow'|'ask'|'deny', rule, reason }. Rules are deliberately conservative where the
// command is high-risk and the parse is uncertain (ask), and quiet for ordinary work.
import fs from 'node:fs';
import path from 'node:path';
import { parseCommand, cmdName, hasShortFlag, positional } from './_shell.mjs';
import { sensitivePath, sensitiveNamesIn } from './_secrets.mjs';
import { readPkg } from './_lib.mjs';

const ok = { decision: 'allow', rule: null, reason: '' };
const res = (decision, rule, reason) => ({ decision, rule, reason });
const PROTECTED = /(^|[\\/])features\.json$|(^|[\\/])\.ultron[\\/](evidence\.json|ledger\.key)$|(^|[\\/])ultron-evidence\.json$/;
const READERS = new Set(['cat', 'less', 'more', 'head', 'tail', 'bat', 'batcat', 'nl', 'od', 'xxd', 'hexdump', 'strings', 'sort', 'uniq', 'cut', 'awk', 'gawk', 'sed', 'grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack', 'diff', 'cmp', 'base64', 'openssl', 'type', 'get-content', 'gc', 'select-string', 'sls', 'vim', 'vi', 'nano', 'emacs', 'code', 'jq', 'yq', 'dotenv', 'xargs', 'tac', 'rev', 'fold', 'pr', 'column', 'iconv', 'gzip', 'zcat', 'tee']);
const COPIERS = new Set(['cp', 'mv', 'scp', 'rsync', 'tar', 'zip', '7z', 'gzip', 'ln', 'copy-item', 'cpi', 'copy', 'move-item', 'install', 'curl', 'wget', 'nc', 'ncat', 'socat']);
const INTERPRETERS = new Set(['node', 'nodejs', 'python', 'python3', 'py', 'ruby', 'perl', 'php', 'deno', 'bun', 'tsx', 'ts-node']);
const INLINE_FLAG = /^(-e|-p|--eval|--print|-c|-r|-E|eval)$/;

// ---------- dev servers & watchers ----------
const SERVER_SCRIPT = /\b(next\s+(dev|start)|vite(?!\s+build)(\s|$)|nodemon|tsx\s+watch|node\s+--watch|bun\s+(--hot|--watch)|webpack(-dev-server|\s+serve)|astro\s+dev|nuxt\s+dev|remix\s+dev|expo\s+start|ng\s+serve|svelte-kit\s+dev|uvicorn|gunicorn|flask\s+run|runserver|http-server|live-server|serve\s|vitest(?!\s+run)(\s|$)|jest\s+--watch|--watch\b)/;
function serverReason(seg, root) {
  const n = cmdName(seg); const a = seg.argv;
  const help = a.some((w) => /^(-h|--help|--version|-v|help)$/.test(w));
  if (help) return null;
  if (n === 'bun' && a.some((w) => /^--(hot|watch)$/.test(w))) return 'bun --hot/--watch never exits';
  if (['npm', 'pnpm', 'yarn', 'bun'].includes(n) && !/^-/.test(a[1] || '')) {
    let script = a[1] === 'run' || a[1] === 'run-script' ? a[2] : a[1];
    if (n === 'npm' && !['run', 'run-script', 'start', 'test', 't', 'restart'].includes(a[1] || '')) return null;
    if (!script || /^(install|i|add|ci|exec|x|dlx|create|init|remove|uninstall|update|audit|publish|pack|link|why|ls|list|outdated|info|view|config)$/.test(script)) return null;
    if (script === 't') script = 'test';
    const dir = seg.cwd && seg.cwd !== '.' ? path.resolve(root, seg.cwd) : root;
    const pkg = readPkg(dir) || readPkg(root) || {}; const body = (pkg.scripts || {})[script];
    if (body && SERVER_SCRIPT.test(body) && !(script === 'test' && /\bvitest\s+run\b|--run\b|CI=/.test(body))) return `"${n} ${script}" runs "${body}" (never exits)`;
    if (!body && /^(dev|start|serve|preview|watch)$/.test(script)) return `"${n} ${script}" starts a long-running server`;
    if (body && /^(dev|serve|preview|watch)$/.test(script)) return `"${n} ${script}" is a long-running script`;
    return null;
  }
  const s = a.join(' ');
  if (n === 'next' && /^(dev|start)$/.test(a[1] || '')) return 'next dev/start never exits';
  if (n === 'vite' && (!a[1] || /^(dev|serve|preview)$/.test(a[1]) || /^-/.test(a[1]))) return 'vite dev server never exits';
  if (n === 'node' && a.some((w) => /^--watch/.test(w))) return 'node --watch never exits';
  if (n === 'bun' && a.some((w) => /^--(hot|watch)$/.test(w))) return 'bun --hot/--watch never exits';
  if (n === 'deno' && a.some((w) => w === '--watch')) return 'deno --watch never exits';
  if (n === 'tsx' && a[1] === 'watch') return 'tsx watch never exits';
  if (['nodemon', 'uvicorn', 'gunicorn', 'http-server', 'live-server', 'webpack-dev-server', 'serve'].includes(n)) return `${n} is a long-running server`;
  if (n === 'flask' && a.includes('run')) return 'flask run never exits';
  if (/^python3?$|^py$/.test(n) && (a.includes('runserver') || (a[1] === '-m' && /^(http\.server|uvicorn|flask)$/.test(a[2] || '')))) return 'python server never exits';
  if (n === 'php' && a.includes('-S')) return 'php -S never exits';
  if (n === 'rails' && /^(s|server)$/.test(a[1] || '')) return 'rails server never exits';
  if (n === 'expo' && a[1] === 'start') return 'expo start never exits';
  if (n === 'ng' && a[1] === 'serve') return 'ng serve never exits';
  if (n === 'webpack' && a[1] === 'serve') return 'webpack serve never exits';
  if (n === 'vitest' && !a.includes('run') && !a.includes('--run') && !seg.env.CI) return 'vitest without "run" is watch mode';
  if (n === 'jest' && a.some((w) => /^--watch/.test(w))) return 'jest --watch never exits';
  if (n === 'docker' && /compose/.test(s) && a.includes('up') && !a.some((w) => /^(-d|--detach)$/.test(w))) return 'docker compose up without -d never exits';
  if ((n === 'cargo' && a[1] === 'watch') || n === 'air' || n === 'watchexec' || n === 'watch') return `${n} is a watcher`;
  return null;
}

// ---------- destructive operations ----------
const HOMEISH = /^(\/|\/\*|~|~\/|~\/\*|\$HOME|\$HOME\/|\$HOME\/\*|\$env:USERPROFILE|\$env:HOMEPATH|%USERPROFILE%|[A-Za-z]:[\\/]?|\*|\.\.?|\.\.?\/|\.\.?\/\*|\.git|\.git\/)$/i;
function outsideRoot(target, seg, root) {
  if (/^[~$%]/.test(target)) return true;
  // Windows drive or UNC paths: outside unless they point inside the project root (compared case-insensitively).
  if (/^([A-Za-z]:[\\/]|\\\\)/.test(target)) { const t = target.replace(/\\/g, '/').toLowerCase(); const r = String(root).replace(/\\/g, '/').toLowerCase(); return !(t.startsWith(r + '/') ); }
  const abs = path.resolve(root, seg.cwd || '.', target.replace(/\\/g, '/'));
  const rel = path.relative(root, abs);
  return rel === '' || rel.startsWith('..') || path.isAbsolute(rel);
}
// Microcontrollers, boards and phones. Ordinary flashing (upload, write_flash, pio run -t upload, picotool load) is normal
// work and is not asked about; erasing a whole chip, burning one-time fuses, protecting flash or unlocking a bootloader is.
function deviceReason(n, a, s) {
  let tool = n.replace(/\.(py|exe)$/, '');
  if (/^python3?$|^py$/.test(n) && a[1] === '-m') tool = String(a[2] || '').replace(/\.py$/, '');
  if (tool === 'espefuse' || (tool === 'idf' && /\befuse[-_](burn|write|read)/.test(s))) {
    if (/\b(burn[-_]\w+|write[-_]protect[-_]efuse|read[-_]protect[-_]efuse|set[-_]flash[-_]voltage|efuse[-_]burn\w*|efuse[-_](write|read)[-_]protect)\b/.test(s)) return { risk: 'critical', why: 'burns ESP32 eFuses: permanent and irreversible (a wrong value can brick the chip)' };
  }
  if (tool === 'esptool' && (/\berase[-_](flash|region)\b/.test(s) || (/\bwrite[-_]flash\b/.test(s) && a.some((w) => /^(-e|--erase-all)$/.test(w))))) return { risk: 'high', why: 'esptool erases the device flash (firmware, NVS data, calibration, Wi-Fi credentials)' };
  if (tool === 'idf' && /\berase[-_](flash|otadata)\b/.test(s)) return { risk: 'high', why: `idf.py ${/otadata/.test(s) ? 'erase-otadata resets OTA state' : 'erase-flash wipes the whole device flash'}` };
  if (['pio', 'platformio'].includes(tool) && a.some((w, i) => /^(-t|--target)$/.test(a[i - 1] || '') && /^(erase|fuses|bootloader)$/.test(w)) || ['pio', 'platformio'].includes(tool) && /--target=(erase|fuses|bootloader)\b/.test(s)) return { risk: 'high', why: 'PlatformIO erase/fuses/bootloader target: wipes flash or rewrites fuses (wrong fuses can brick an AVR)' };
  if (tool === 'st-flash' && /\berase\b/.test(s)) return { risk: 'high', why: 'st-flash erase wipes the STM32 flash' };
  if (/^stm32_programmer_cli$/i.test(tool) && a.some((w) => /^(-e|--erase|-ob|--optionbytes)$/i.test(w))) return { risk: 'critical', why: 'STM32CubeProgrammer erase or option-byte change (RDP level 2 is permanent)' };
  if (tool === 'openocd' && /\b(mass_erase|flash\s+erase_(sector|address)|\w+x\s+(lock|unlock))\b/.test(s)) return { risk: 'high', why: 'OpenOCD mass erase / lock / unlock of the target flash' };
  if (tool === 'nrfjprog' && a.some((w) => /^(--eraseall|-e|--recover|--eraseuicr|--qspieraseall)$/.test(w)) || tool === 'nrfutil' && /\b(erase|recover)\b/.test(s)) return { risk: 'high', why: 'Nordic erase/recover wipes the device' };
  if (['pyocd', 'probe-rs'].includes(tool) && /\berase\b/.test(s)) return { risk: 'high', why: `${tool} erase wipes the target flash` };
  if (tool === 'avrdude' && (a.includes('-e') || /-U\s*(l|h|e)?fuse\d?:w|-U\s*lock:w/.test(s))) return { risk: 'high', why: 'avrdude chip erase or fuse/lock write (wrong fuses can brick the MCU or need a high-voltage programmer)' };
  if (tool === 'picotool' && /\botp\s+(set|load|permissions)\b/.test(s)) return { risk: 'critical', why: 'picotool writes RP2350 OTP: permanent and irreversible' };
  if (tool === 'picotool' && /\berase\b/.test(s)) return { risk: 'high', why: 'picotool erase wipes the board flash' };
  if (tool === 'fastboot' && (/^(erase|format|flash|wipe|-w)$/.test(a[1] || '') || a.includes('-w') || /\b(oem\s+unlock|flashing\s+(unlock|lock)(_critical)?)\b/.test(s))) return { risk: 'high', why: 'fastboot flash/erase/unlock rewrites a phone partition or wipes user data' };
  if (tool === 'flashrom' && a.some((w) => /^(-w|--write|-E|--erase)$/.test(w))) return { risk: 'critical', why: 'flashrom writes or erases a BIOS/firmware chip' };
  return null;
}
const SQL_DANGER =/\b(DROP\s+(DATABASE|SCHEMA|TABLE)|TRUNCATE\s+(TABLE\s+)?\w|DELETE\s+FROM\s+[\w."]+\s*(;|$|"|')|UPDATE\s+[\w."]+\s+SET\s+[^;]*?(;|$)(?<!WHERE[^;]*))/i;
function destructiveReason(seg, root) {
  const n = cmdName(seg); const a = seg.argv; const s = a.join(' ');
  const pos = positional(a);
  if (n === 'rm' || n === 'rmdir' || ['remove-item', 'ri', 'del', 'erase', 'rd'].includes(n)) {
    const rec = n === 'rm' ? hasShortFlag(a, 'r') || hasShortFlag(a, 'R') || a.includes('--recursive') : a.some((w) => /^(-r|-recurse|\/s)$/i.test(w)) || n === 'rd';
    const targets = (n === 'rm' ? pos : a.slice(1).filter((w) => !/^[-/]/.test(w) || /^\//.test(w) && !/^\/[sq]$/i.test(w)));
    if (rec && targets.some((t) => HOMEISH.test(t) || outsideRoot(t, seg, root))) return { risk: 'critical', why: `recursive delete of ${targets.join(' ')} (root, home, parent, whole project or outside the project)` };
    if (rec && !targets.length) return { risk: 'high', why: 'recursive delete with an unclear target' };
  }
  if (n === 'git') {
    const sub = a[1];
    if (sub === 'push' && a.some((w) => /^(--force|-f|--force-with-lease.*|--mirror|--delete|-d)$/.test(w) || /^\+|^:/.test(w))) return { risk: 'high', why: 'force push / remote delete rewrites shared history' };
    if (sub === 'reset' && a.includes('--hard')) return { risk: 'high', why: 'git reset --hard discards uncommitted work' };
    if (sub === 'clean' && a.some((w) => /^-[a-zA-Z]*f/.test(w))) return { risk: a.some((w) => /x/i.test(w) && /^-/.test(w)) ? 'critical' : 'high', why: 'git clean deletes untracked files' + (a.some((w) => /^-[a-zA-Z]*x/.test(w)) ? ' including ignored ones such as .env' : '') };
    if ((sub === 'checkout' && (a.includes('.') || a.includes('--') && a.slice(a.indexOf('--') + 1).length)) || (sub === 'restore' && !a.includes('--staged'))) return { risk: 'high', why: 'discards uncommitted changes' };
    if (sub === 'branch' && a.some((w) => /^(-D|--delete --force)$/.test(w))) return { risk: 'high', why: 'force-deletes a branch' };
    if (sub === 'stash' && /^(clear|drop)$/.test(a[2] || '')) return { risk: 'high', why: 'drops stashed work' };
    if (['rebase', 'filter-branch', 'filter-repo'].includes(sub) || (sub === 'reflog' && a[2] === 'expire') || (sub === 'gc' && a.some((w) => /--prune=now/.test(w))) || (sub === 'update-ref' && a.includes('-d'))) return { risk: 'high', why: `git ${sub} rewrites or prunes history` };
  }
  if (n === 'prisma' && (/migrate\s+reset/.test(s) || /db\s+push/.test(s) && /--force-reset|--accept-data-loss/.test(s))) return { risk: 'critical', why: 'Prisma reset destroys database data' };
  if (n === 'drizzle-kit' && /\bdrop\b|push.*--force/.test(s)) return { risk: 'critical', why: 'drizzle-kit drop/force push destroys data' };
  if (['dropdb', 'dropuser'].includes(n) || (n === 'mysqladmin' && a.includes('drop'))) return { risk: 'critical', why: `${n} destroys a database` };
  if (['psql', 'mysql', 'sqlite3', 'mariadb', 'mongosh', 'mongo', 'cockroach', 'clickhouse-client', 'supabase'].includes(n)) {
    if (SQL_DANGER.test(s) && !/\bWHERE\b/i.test(s.split(/DELETE|UPDATE/i).pop() || '') || /DROP\s+(DATABASE|SCHEMA|TABLE)|TRUNCATE/i.test(s) || /dropDatabase\(\)|\.drop\(\)/.test(s) || (n === 'supabase' && /db\s+reset/.test(s))) return { risk: 'critical', why: 'SQL that drops, truncates or deletes without WHERE' };
  }
  if (n === 'redis-cli' && /\bflush(all|db)\b/i.test(s)) return { risk: 'critical', why: 'redis FLUSHALL/FLUSHDB' };
  if (/^python3?$/.test(n) && a.includes('manage.py') && /\b(flush|reset_db|sqlflush)\b/.test(s)) return { risk: 'critical', why: 'Django flush deletes all data' };
  if (n === 'alembic' && a[1] === 'downgrade') return { risk: 'high', why: 'alembic downgrade can drop tables/columns' };
  if (n === 'rails' && /db:(drop|reset|purge)/.test(s)) return { risk: 'critical', why: 'rails db drop/reset' };
  // publish / deploy / infrastructure
  if (['npm', 'pnpm', 'yarn', 'bun'].includes(n) && /^(publish|unpublish|deprecate)$/.test(a[1] || '')) return { risk: 'high', why: 'publishes to a public registry' };
  if (n === 'vercel' && (a.includes('--prod') || /^(promote|rollback|remove|rm)$/.test(a[1] || ''))) return { risk: 'high', why: 'production deploy / removal on Vercel' };
  if (n === 'netlify' && a[1] === 'deploy' && a.includes('--prod')) return { risk: 'high', why: 'production deploy on Netlify' };
  if (['fly', 'flyctl'].includes(n) && /^(deploy|destroy|apps)$/.test(a[1] || '')) return { risk: 'high', why: 'Fly.io deploy/destroy' };
  if (n === 'railway' && /^(up|down|delete)$/.test(a[1] || '')) return { risk: 'high', why: 'Railway deploy/delete' };
  if (n === 'heroku' && /destroy|apps:destroy|pg:reset/.test(s)) return { risk: 'critical', why: 'Heroku destroy/reset' };
  if (n === 'gh' && (/^release$/.test(a[1] || '') && a[2] === 'create' || /^repo$/.test(a[1] || '') && a[2] === 'delete')) return { risk: 'high', why: 'GitHub release/repo change' };
  if (n === 'docker' && (a[1] === 'push' || /system\s+prune|volume\s+(rm|prune)|compose\s+down.*(-v|--volumes)/.test(s))) return { risk: 'high', why: 'docker push / prune / volume removal' };
  if (n === 'eas' && /^(submit|update)$/.test(a[1] || '')) return { risk: 'high', why: 'EAS store submission / OTA update' };
  if (n === 'firebase' && /deploy|projects:delete|database:remove|firestore:delete/.test(s)) return { risk: 'high', why: 'Firebase deploy/delete' };
  if (n === 'wrangler' && /^(deploy|publish|delete)$/.test(a[1] || '')) return { risk: 'high', why: 'Cloudflare deploy/delete' };
  if (['serverless', 'sls'].includes(n) && /^(deploy|remove)$/.test(a[1] || '')) return { risk: 'high', why: 'Serverless deploy/remove' };
  if (n === 'cdk' && /^(deploy|destroy)$/.test(a[1] || '')) return { risk: 'high', why: 'AWS CDK deploy/destroy' };
  if (n === 'terraform' && /^(apply|destroy|import|state)$/.test(a[1] || '')) return { risk: 'critical', why: `terraform ${a[1]} changes real infrastructure` };
  if (n === 'pulumi' && /^(up|destroy|refresh)$/.test(a[1] || '')) return { risk: 'critical', why: `pulumi ${a[1]} changes real infrastructure` };
  if (n === 'kubectl' && /^(apply|delete|replace|scale|drain|rollout|patch|create|edit)$/.test(a[1] || '')) return { risk: 'high', why: `kubectl ${a[1]} changes a cluster` };
  if (n === 'helm' && /^(install|upgrade|uninstall|delete|rollback)$/.test(a[1] || '')) return { risk: 'high', why: `helm ${a[1]} changes a cluster` };
  if (n === 'aws' && (/\b(rm|rb|delete-\w+|terminate-\w+|remove-\w+|deregister-\w+|purge-\w+)\b/.test(s) || /s3\s+(sync|mv).*--delete/.test(s))) return { risk: 'critical', why: 'AWS delete/terminate' };
  if (['gcloud', 'az', 'doctl', 'linode-cli', 'hcloud'].includes(n) && /\b(delete|destroy|remove|purge)\b/.test(s)) return { risk: 'critical', why: `${n} delete` };
  if (n === 'gcloud' && /\bdeploy\b/.test(s)) return { risk: 'high', why: 'gcloud deploy' };
  if (/^mkfs(\.|$)|^mke2fs$|^mkswap$/.test(n) || ['fdisk', 'sfdisk', 'gdisk', 'cfdisk', 'diskpart', 'format', 'wipefs', 'blkdiscard', 'format-volume', 'clear-disk', 'initialize-disk'].includes(n) || (n === 'dd' && a.some((w) => /^of=\/dev\//.test(w))) || (n === 'shred' && pos.some((t) => /^\/dev\//.test(t))) || (n === 'sgdisk' && a.some((w) => /^(-Z|--zap-all|-o|--clear)$/.test(w))) || (n === 'parted' && /\b(rm|mklabel|mktable)\b/.test(s)) || (n === 'diskutil' && /\b(erase\w*|zeroDisk|randomDisk|secureErase|partitionDisk)\b/i.test(s))) return { risk: 'critical', why: 'disk-level destructive command (erases a disk, partition or filesystem)' };
  // Devices and firmware: erasing flash, burning eFuses or fuses and unlocking bootloaders can brick hardware or wipe it.
  const fw = deviceReason(n, a, s);
  if (fw) return fw;
  if (['shutdown', 'reboot', 'halt', 'poweroff'].includes(n)) return { risk: 'high', why: 'stops the machine' };
  if ((n === 'chmod' || n === 'chown') && (hasShortFlag(a, 'R') || a.includes('--recursive')) && pos.some((t) => HOMEISH.test(t))) return { risk: 'high', why: 'recursive permission change on a root/home folder' };
  return null;
}

// ---------- file writes to protected ultron state ----------
function writesProtected(seg) {
  const n = cmdName(seg); const a = seg.argv;
  const hit = (w) => PROTECTED.test(String(w).replace(/\\/g, '/'));
  if (seg.redirects.some((r) => /^(\d*>>?|&>>?|>\|)$/.test(r.op) && hit(r.target))) return 'redirects output into it';
  if (n === 'tee' && a.slice(1).some(hit)) return 'tee writes it';
  if (['sed', 'perl', 'gawk', 'awk'].includes(n) && a.some((w) => /^(-i|--in-place|-i\S+|inplace)$/.test(w)) && a.some(hit)) return 'in-place edit';
  if (['cp', 'mv', 'install', 'rsync', 'ln', 'copy-item', 'cpi', 'move-item', 'mi', 'copy', 'move', 'rm', 'remove-item', 'ri', 'del', 'unlink', 'truncate', 'sponge', 'touch'].includes(n) && a.slice(1).some(hit)) return `${n} replaces or deletes it`;
  if (['set-content', 'sc', 'add-content', 'ac', 'out-file', 'clear-content'].includes(n) && a.some(hit)) return `${n} writes it`;
  if (n === 'git' && /^(checkout|restore|reset|stash|apply|am|cherry-pick|revert)$/.test(a[1] || '') && a.some(hit)) return 'git overwrites it';
  if (INTERPRETERS.has(n) && a.some((w) => INLINE_FLAG.test(w))) { const code = a.join(' '); if (hit(code) || /features\.json|evidence\.json|ledger\.key|ULTRON_LEDGER_KEY/.test(code)) if (/write|open\s*\([^)]*['"][wa+]|dump|rename|unlink|truncate|Set-Content|>\s*/i.test(code)) return 'inline script writes it'; }
  return null;
}
// ---------- secrets read through commands ----------
// The operand that is a search pattern, sed/awk program or jq filter, not a file: `grep -rn ".env" src` reads no .env.
// Flags listed here take a separate value. Listing too few only makes a value count as the pattern (more is checked);
// a flag listed wrongly could hide a file, so each list holds only flags that really take a value.
const VAL1 = (s) => new Map(s.split(' ').map((f) => [f, 1]));
const PATTERN_TOOLS = {
  grep: { val: VAL1('-e -f -A -B -C -m -d -D --regexp --file --after-context --before-context --context --max-count --devices --directories --include --exclude --exclude-dir --exclude-from --label --binary-files --group-separator'), given: /^-[A-Za-z]*[ef]|^--(regexp|file)\b/ },
  rg: { val: VAL1('-e -f -A -B -C -m -g -t -T -E -j -M -r -d --regexp --file --after-context --before-context --context --max-count --glob --iglob --type --type-not --type-add --type-clear --encoding --threads --max-columns --replace --max-depth --sort --sortr --pre --pre-glob --ignore-file --context-separator --path-separator --max-filesize --engine --color --colors'), given: /^-[A-Za-z]*[ef]|^--(regexp|file|files|type-list)\b/ },
  ag: { val: VAL1('-A -B -C -G -m -p --ignore --ignore-dir --file-search-regex --depth --path-to-ignore'), given: /^-[A-Za-z]*[gf]$|^--(files-with|file-search)/ },
  sed: { val: VAL1('-l --line-length'), given: /^-[A-Za-z]*[ef]|^--(expression|file)\b/ },
  awk: { val: VAL1('-v -F --assign --field-separator'), given: /^-[A-Za-z]*[fE]|^--(file|exec)\b/ },
  jq: { val: new Map([['--arg', 2], ['--argjson', 2], ['--slurpfile', 2], ['--rawfile', 2], ['--indent', 1], ['-L', 1]]), given: /^-[A-Za-z]*f|^--from-file\b/ },
};
for (const [alias, to] of [['egrep', 'grep'], ['fgrep', 'grep'], ['ack', 'ag'], ['gawk', 'awk'], ['yq', 'jq']]) PATTERN_TOOLS[alias] = PATTERN_TOOLS[to];
function patternOperand(n, a) {
  const spec = PATTERN_TOOLS[n]; if (!spec) return -1;
  if (a.slice(1).some((w) => spec.given.test(w))) return -1; // pattern given by flag (-e, -f, --files): every operand is a path
  for (let i = 1; i < a.length; i++) {
    const w = a[i];
    if (w === '--') return i + 1 < a.length ? i + 1 : -1;
    if (/^-./.test(w)) { i += spec.val.get(w) || 0; continue; }
    return i;
  }
  return -1;
}
const TOOL_GLOB_FLAG = /^(-g|--glob|--iglob|--include|--exclude|--pre-glob)$/;
const COMMON_SECRET_NAMES = ['.env', '.env.local', '.env.production', 'id_rsa', 'id_ed25519', 'credentials', 'secrets.json', 'server.key', 'private.pem'];
const SECRET_DIR = /(^|\/)(\.?secrets?|credentials|\.ssh|\.aws|\.gnupg|\.kube|private|keys?)(\/|$)/i;
function readsSecret(seg, root) {
  const n = cmdName(seg); const a = seg.argv; const cwd = path.resolve(root, seg.cwd || '.');
  const skip = patternOperand(n, a);
  const words = [...a.slice(1).map((w, i) => ({ w, toolGlob: TOOL_GLOB_FLAG.test(a[i]) || /^--(i?glob|include|exclude)=/.test(w) })).filter((_, i) => i + 1 !== skip),
    ...seg.redirects.filter((r) => r.op === '<').map((r) => ({ w: r.target }))];
  const sens0 = (w) => { const v = String(w).replace(/^@/, '').replace(/^[^=]+=@?/, (m) => (/@/.test(m) ? '' : m)); return sensitivePath(v, cwd) || sensitivePath(String(w).replace(/^.*=@?/, ''), cwd); };
  // A file pattern the shell expands (cat .env*, cp secrets/* x) is matched against the folder it names, or against common
  // secret names when that folder cannot be read ($DIR/*, ~/.ssh/*). A pattern a tool applies at any depth (rg -g '.env*',
  // grep --include) is also matched against common secret names when the pattern itself names secrets. A quoted pattern
  // is literal: the shell does not expand "*.json".
  const sens = ({ w, toolGlob }) => {
    const direct = sens0(w); if (direct || !/[*?[]/.test(String(w))) return direct;
    if (!toolGlob && seg.globs && !seg.globs.has(w)) return null;
    const g = String(w).replace(/^--[\w-]+=/, '').replace(/\\/g, '/'); const dir = path.posix.dirname(g); const pat = path.posix.basename(g);
    let src = '';
    for (let i = 0; i < pat.length; i++) {
      const c = pat[i];
      if (c === '*') src += '.*'; else if (c === '?') src += '.';
      else if (c === '[' && pat.indexOf(']', i + 2) > 0) { const j = pat.indexOf(']', i + 2); src += '[' + pat.slice(i + 1, j).replace(/^!/, '^').replace(/\\/g, '\\\\') + ']'; i = j; }
      else src += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
    const re = new RegExp('^' + src + '$', 'i');
    const dotOk = (nme) => toolGlob || !nme.startsWith('.') || pat.startsWith('.'); // a shell * does not match a leading dot
    let names = null; if (!/[*?[]/.test(dir)) try { names = fs.readdirSync(path.resolve(cwd, dir)); } catch {}
    const lit = (rep) => g.replace(/\[[^\]]*\]/g, rep).replace(/[*?]/g, rep);
    const hint = toolGlob && (sens0(lit('')) || sens0(lit('x')) || SECRET_DIR.test(dir));
    for (const nme of [...(names || COMMON_SECRET_NAMES), ...(names && hint ? COMMON_SECRET_NAMES : [])]) if (re.test(nme) && dotOk(nme)) { const why = sens0(dir === '.' ? nme : `${dir}/${nme}`); if (why) return `${g} matches ${nme}: ${why}`; }
    return null;
  };
  if (READERS.has(n) || COPIERS.has(n)) { for (const w of words) { const why = sens(w); if (why) return `${n} ${w.w}: ${why}`; } }
  if (n === 'source' || n === '.') return null; // loads into the shell without printing
  if (INTERPRETERS.has(n) && a.some((w) => INLINE_FLAG.test(w))) { const found = sensitiveNamesIn(a.join(' '), path.resolve(root, seg.cwd || '.')); if (found.length) return `inline ${n} script references ${found[0].word}: ${found[0].why}`; }
  if (seg.redirects.some((r) => r.op === '<' && sens({ w: r.target }))) return 'input redirected from a secrets file';
  return null;
}
const RAW_RISK = /rm\s+-\w*r|--force|reset\s+--hard|DROP\s|TRUNCATE|\.env\b|id_rsa|features\.json|evidence\.json|ledger\.key|ULTRON_LEDGER_KEY|publish|deploy|destroy|delete/i;

// cwd: the session's working directory (hook input), when it differs from the project root after an earlier `cd`:
// relative paths in the command resolve against it.
export function classifyBash(command, { root, cwd = null, runInBackground = false, shell = 'posix' } = {}) {
  const base = cwd && path.isAbsolute(String(cwd)) ? String(cwd) : root;
  const cmd = String(command || '');
  if (!cmd.trim()) return ok;
  // The shared evidence key signs ultron-evidence.json: printing or exporting it would let anyone forge evidence.
  if (/\$\{?ULTRON_LEDGER_KEY\b|\$env:ULTRON_LEDGER_KEY|printenv\s+ULTRON_LEDGER_KEY|ULTRON_LEDGER_KEY\s*=|getenv\(\s*['"]ULTRON_LEDGER_KEY|environ\[?\.?(get\()?\s*['"]ULTRON_LEDGER_KEY|process\.env\.ULTRON_LEDGER_KEY/.test(cmd)) return res('deny', 'ledger-key', 'This reads or sets ULTRON_LEDGER_KEY, the secret that signs shared evidence. Only feat.mjs uses it; ask the user to manage it in the environment settings.');
  let parsed;
  try { parsed = parseCommand(cmd, { shell }); } catch (e) { return RAW_RISK.test(cmd) ? res('ask', 'parse-error', `could not parse this command safely (${e.message}); confirm it`) : ok; }
  const findings = [];
  for (const seg of parsed.segments) {
    if (!seg.argv.length && !seg.redirects.length) continue;
    if (root) seg.cwd = path.resolve(base || root, seg.cwd || '.');
    const w = writesProtected(seg); if (w) findings.push(res('deny', 'feature-integrity', `This would modify features.json or the evidence ledger outside ultron (${w}). Edit features.json with the Edit tool (adding or changing failing features only); only "feat.mjs done/verify/reopen" change verification state.`));
    const sr = readsSecret(seg, root); if (sr) findings.push(res('deny', 'secrets', `Secret file access blocked (${sr}). Use .env.example for variable names and ask the user for values.`));
    const d = destructiveReason(seg, root); if (d) findings.push(res('ask', 'destructive', `${d.risk.toUpperCase()}: ${d.why}. This approval covers this single command only.`));
    if (!runInBackground && !seg.background && !seg.bounded) { const s = serverReason(seg, root); if (s) findings.push(res('deny', 'server', `${s}. Use "node .claude/ultron/smoke.mjs" (routes, browser, --audit) or "node .claude/ultron/flow.mjs <id>": they start, test and stop the app. If it must keep running, use run_in_background.`)); }
  }
  if (parsed.uncertain && !findings.length && RAW_RISK.test(cmd)) findings.push(res('ask', 'uncertain-parse', 'This command uses shell features ultron cannot fully parse (heredoc, encoded command or unbalanced quotes) and contains high-risk words. Confirm it.'));
  if (!findings.length) return ok;
  const rank = { deny: 2, ask: 1, allow: 0 };
  findings.sort((x, y) => rank[y.decision] - rank[x.decision]);
  const top = findings[0];
  return { ...top, reason: [...new Set(findings.filter((f) => f.decision === top.decision).map((f) => f.reason))].join(' | '), all: findings };
}

// ---------- file tools ----------
const GENERATED = /(^|\/)(node_modules|\.next|dist|build|out|coverage|\.turbo|\.svelte-kit|\.expo|__pycache__|\.venv|venv)\//;
const LOCK = /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|poetry\.lock|uv\.lock|Pipfile\.lock|composer\.lock|Cargo\.lock)$/;
const DOCS_OK = /node_modules\/.*(\/dist\/docs\/|\.d\.ts$|\.d\.mts$|README\.md$|CHANGELOG\.md$|\/package\.json$|\/docs\/)/i;
export function relTo(root, p) { const abs = path.isAbsolute(p) || /^[A-Za-z]:[\\/]/.test(p) ? p : path.join(root, p); return path.relative(root, abs).replace(/\\/g, '/'); }
export function classifyFile(toolName, ti, root) {
  const fp = ti.file_path || ti.notebook_path || ti.path || '';
  if (!fp) return ok;
  const r = relTo(root, String(fp).replace(/\\/g, '/'));
  const why = sensitivePath(fp, root);
  if (why) return toolName === 'Read' || toolName === 'Grep' || toolName === 'NotebookRead' ? res('deny', 'secrets', `${why}: reading it puts secrets into the conversation. Use .env.example for names; ask the user for values.`) : res('ask', 'secrets', `${why}: writing it can overwrite real credentials. Confirm.`);
  if (/(^|\/)\.ultron\/(evidence\.json|ledger\.key)$|(^|\/)ultron-evidence\.json$/.test(r)) return res('deny', 'feature-integrity', 'The evidence ledger is written only by feat.mjs.');
  if (r.startsWith('..')) return ok;
  if (toolName === 'Read') {
    if (LOCK.test(r) || (GENERATED.test(r) && !DOCS_OK.test(r)) || /\.min\.(js|css)$|\.map$/.test(r)) return res('deny', 'tokens', `${r} is generated or a lockfile: reading it wastes context. Grep it for the one thing you need, or read the source, the package README, .d.ts or bundled docs.`);
    if (/^\.ultron\/logs\//.test(r) && !ti.limit) { let sz = 0; try { sz = fs.statSync(path.join(root, r)).size; } catch {} if (sz > 20_000) return res('deny', 'tokens', `This log is ${Math.round(sz / 1024)} KB. Grep it (grep -n "error" ${r}) or Read with offset/limit.`); }
    return ok;
  }
  if (toolName === 'Grep') return ok;
  if (LOCK.test(r) || GENERATED.test(r)) return res('deny', 'generated', `${r} is generated or a lockfile: change the source or run the package manager instead.`);
  return ok;
}
// features.json edits through Edit/Write/MultiEdit: compare old and new contracts.
export function featureEditProblems(oldTxt, newTxt) {
  let B; try { B = JSON.parse(newTxt); } catch (e) { return [`the result would not be valid JSON (${e.message.split('\n')[0]})`]; }
  let A; try { A = JSON.parse(oldTxt); } catch { A = null; }
  const lb = Array.isArray(B) ? B : B && Array.isArray(B.features) ? B.features : null;
  if (!lb) return ['the result must be an array or { "features": [...] }'];
  const P = []; const seen = new Set();
  for (const g of lb) { if (!g || typeof g.id !== 'string') P.push('a feature without a string id'); else if (seen.has(g.id)) P.push(`duplicate id ${g.id}`); else seen.add(g.id); }
  if (!A) return P;
  const la = Array.isArray(A) ? A : A.features || [];
  const mb = new Map(lb.filter((g) => g && g.id).map((g) => [g.id, g]));
  for (const f of la) {
    const g = mb.get(f.id);
    if (!g) { P.push(`removes or renames ${f.id}`); continue; }
    if (!f.passes && g.passes) P.push(`marks ${f.id} passing by hand`);
    if (f.passes && g.passes) {
      if (JSON.stringify([f.steps, f.before, f.after]) !== JSON.stringify([g.steps, g.before, g.after])) P.push(`changes the acceptance steps of passing ${f.id}`);
      if (JSON.stringify(f.evidence) !== JSON.stringify(g.evidence)) P.push(`changes the evidence of passing ${f.id}`);
    }
  }
  for (const g of lb) if (g && !la.some((f) => f.id === g.id) && g.passes) P.push(`adds ${g.id} already passing`);
  return P;
}
export function applyEdits(text, edits) {
  let out = text;
  for (const e of edits) {
    if (e.old_string == null) continue;
    if (e.replace_all) out = out.split(e.old_string).join(e.new_string ?? '');
    else out = out.replace(e.old_string, () => e.new_string ?? '');
  }
  return out;
}
