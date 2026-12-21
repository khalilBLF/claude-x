#!/usr/bin/env node
// Package safety: stops hallucinated and typo-squatted dependencies before they are installed (slopsquatting).
// Research: code LLMs invent package names (>=5% commercial, ~22% open models; 43% of invented names repeat), and
// attackers register those names. Used by the PreToolUse hook; also a CLI:
//   node pkg.mjs npm zod lodahs          node pkg.mjs pip fastapi reqeusts
//   node pkg.mjs --cmd "npm i -E zod lodahs"
// Verdicts: block (does not exist), ask (very new / near-duplicate / few downloads / install scripts / custom registry),
//           warn (deprecated), unknown (registry unreachable: NOT verified), ok.

const TOP_NPM = `react react-dom next vue nuxt svelte @sveltejs/kit angular @angular/core solid-js preact astro vite webpack esbuild rollup
typescript tsx ts-node @types/node @types/react @types/react-dom eslint prettier jest vitest mocha chai supertest playwright @playwright/test
puppeteer cypress express fastify koa hono @hono/node-server nestjs @nestjs/core axios node-fetch ky got undici lodash underscore ramda
date-fns dayjs moment luxon zod yup joi valibot ajv class-validator prisma @prisma/client drizzle-orm drizzle-kit mongoose mongodb pg mysql2
better-sqlite3 sqlite3 redis ioredis kysely knex sequelize typeorm @supabase/supabase-js firebase firebase-admin stripe @stripe/stripe-js
next-auth @auth/core better-auth jsonwebtoken jose bcrypt bcryptjs argon2 passport helmet cors cookie-parser express-rate-limit dotenv
uuid nanoid cuid @paralleldrive/cuid2 clsx classnames tailwindcss @tailwindcss/postcss @tailwindcss/vite postcss autoprefixer
tailwind-merge class-variance-authority lucide-react @radix-ui/react-dialog @radix-ui/react-slot shadcn framer-motion motion
react-hook-form @hookform/resolvers @tanstack/react-query @tanstack/react-table swr zustand jotai redux @reduxjs/toolkit react-redux
react-router react-router-dom @remix-run/react i18next react-i18next next-intl socket.io socket.io-client ws chalk commander yargs
inquirer ora execa glob fast-glob chokidar fs-extra rimraf cross-env concurrently nodemon pm2 sharp multer formidable busboy
nodemailer resend @sendgrid/mail twilio openai @anthropic-ai/sdk ai @ai-sdk/openai @ai-sdk/anthropic langchain @langchain/core
pino winston morgan debug sentry @sentry/node @sentry/nextjs expo expo-router react-native react-native-web @expo/vector-icons
react-native-reanimated react-native-gesture-handler grammy telegraf discord.js @slack/bolt three @react-three/fiber chart.js
recharts d3 leaflet mapbox-gl qrcode pdfkit pdf-lib xlsx exceljs papaparse marked markdown-it dompurify isomorphic-dompurify
sanitize-html cheerio jsdom msw @faker-js/faker husky lint-staged knip depcheck @biomejs/biome turbo nx lerna serve http-server
@vercel/analytics @vercel/og @upstash/redis @upstash/ratelimit bullmq zod-to-json-schema superjson trpc @trpc/server @trpc/client
graphql @apollo/client @apollo/server immer qs query-string semver yaml js-yaml xml2js iconv-lite lru-cache p-limit p-queue
@chargily/chargily-pay socket.io-redis web-push sonner react-hot-toast embla-carousel-react cmdk vaul input-otp react-day-picker`.split(/\s+/);
const TOP_PY = `fastapi uvicorn starlette pydantic pydantic-settings sqlalchemy alembic sqlmodel psycopg psycopg2 psycopg2-binary asyncpg
django djangorestframework flask flask-sqlalchemy flask-login gunicorn celery redis rq requests httpx httpx2 aiohttp urllib3 beautifulsoup4
lxml selenium playwright scrapy numpy pandas polars scipy scikit-learn matplotlib seaborn plotly jupyter notebook ipython pytest
pytest-asyncio pytest-cov hypothesis coverage ruff black isort mypy pyright flake8 pylint pre-commit tox nox poetry uv pip setuptools
wheel twine python-dotenv pyyaml toml tomli orjson ujson rich typer click loguru structlog tenacity cachetools pillow opencv-python
torch torchvision tensorflow keras transformers datasets accelerate sentence-transformers tokenizers openai anthropic langchain
langchain-core langchain-openai langchain-community langgraph llama-index chromadb faiss-cpu qdrant-client pinecone tiktoken
python-telegram-bot aiogram pyrogram telethon discord.py jinja2 markupsafe passlib bcrypt argon2-cffi pyjwt python-jose cryptography
paramiko boto3 botocore google-cloud-storage stripe twilio sendgrid pymongo motor elasticsearch websockets python-multipart email-validator
apscheduler arrow pendulum python-dateutil pytz babel jsonschema marshmallow attrs dataclasses-json tqdm psutil watchdog streamlit gradio`.split(/\s+/);

const norm = (s, mgr) => (mgr === 'pip' ? s.toLowerCase().replace(/[-_.]+/g, '-') : s.toLowerCase());
function dist(a, b) { // Damerau-Levenshtein (optimal string alignment)
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    const c = a[i - 1] === b[j - 1] ? 0 : 1;
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[a.length][b.length];
}
function nearFamous(name, mgr) {
  const list = mgr === 'pip' ? TOP_PY : TOP_NPM; const n = norm(name, mgr);
  if (list.some((t) => norm(t, mgr) === n)) return null;
  const bare = n.replace(/^@[^/]+\//, '');
  for (const t of list) {
    const tn = norm(t, mgr); const tb = tn.replace(/^@[^/]+\//, '');
    const limit = tb.length >= 9 ? 2 : 1;
    if (tb.length >= 4 && (dist(bare, tb) <= limit && bare !== tb)) return t;
    if (n !== tn && bare === tb && n.startsWith('@')) return t; // @evil/react vs react
  }
  return null;
}

// ---------- command parsing (shell-aware) ----------
import fsSync from 'node:fs';
import pathMod from 'node:path';
import { parseCommand, cmdName } from './_shell.mjs';
const NPM_OPT_WITH_VALUE = new Set(['--registry', '--filter', '-F', '--prefix', '--save-prefix', '--tag', '--workspace', '-w', '--cwd', '--dir', '-C', '--cache', '--userconfig', '--network-concurrency', '--modules-folder']);
const PIP_OPT_WITH_VALUE = new Set(['-r', '--requirement', '-c', '--constraint', '-e', '--editable', '-i', '--index-url', '--extra-index-url', '-f', '--find-links', '--target', '-t', '--prefix', '--root', '--python', '-p', '--group', '--extra', '--source', '--platform', '--trusted-host']);
function stripSpec(spec, mgr) {
  if (!spec || /^[.~/\\]|^[A-Za-z]:[\\/]|^file:|^git[+:]|^https?:|^github:|^workspace:|^link:|^portal:|^npm:|\.tgz$|\.whl$|\.tar\.gz$|\.zip$/.test(spec)) return null;
  if (mgr === 'pip') return spec.replace(/\[.*?\]/, '').split(/[<>=!~;@ ]/)[0] || null;
  if (spec.startsWith('@')) { const i = spec.indexOf('@', 1); return i > 0 ? spec.slice(0, i) : spec; }
  // user/repo (no @scope) is a GitHub shorthand, not a registry name: a registry 404 for it is no evidence of a fake package.
  if (/^[A-Za-z0-9_-][\w.-]*\/[\w.-]+(#.*)?$/.test(spec.split('@')[0])) return null;
  return spec.split('@')[0] || null;
}
function argsAfter(argv, from, withValue) {
  const out = []; const opts = {};
  for (let k = from; k < argv.length; k++) {
    const w = argv[k];
    if (w === '--') continue;
    if (/^-/.test(w)) { const [flag, val] = w.split('='); if (withValue.has(flag)) { opts[flag] = val !== undefined ? val : argv[++k]; } else opts[flag] = true; continue; }
    out.push(w);
  }
  return { specs: out, opts };
}
export function packagesInCommand(cmd, { root = process.cwd() } = {}) {
  const out = []; let parsed;
  try { parsed = parseCommand(cmd); } catch { return out; }
  const add = (mgr, raw, extra = {}) => {
    const s = String(raw).replace(/^["']|["']$/g, '');
    // npm i user/repo installs straight from GitHub: not a registry package, confirmed like a custom registry.
    if (mgr === 'npm' && !extra.npx && /^[A-Za-z0-9_-][\w.-]*\/[\w.-]+(#\S*)?$/.test(s)) { out.push({ mgr, name: '(github)', registry: `GitHub ${s}` }); return; }
    const n = stripSpec(s, mgr); if (n) out.push({ mgr, name: n, ...extra });
  };
  for (const seg of parsed.segments) {
    const a = seg.argv; if (!a.length) continue;
    const n = cmdName(seg);
    if (seg.runner) { // npx x / bunx x / pnpm dlx x / yarn dlx x / npm exec x
      add('npm', a[0], { npx: true, cwd: seg.cwd });
      if (cmdName({ argv: [a[0]] }) === 'cross-env') continue;
      continue;
    }
    if (['npm', 'pnpm', 'yarn', 'bun'].includes(n)) {
      let i = 1; if (n === 'yarn' && a[1] === 'global') i = 2;
      const sub = a[i];
      if (/^(i|in|install|isntall|add)$/.test(sub || '')) {
        const { specs, opts } = argsAfter(a, i + 1, NPM_OPT_WITH_VALUE);
        if (opts['--registry']) out.push({ mgr: 'npm', name: '(registry)', registry: opts['--registry'] });
        for (const sp of specs) add('npm', sp);
      } else if (/^(create|init)$/.test(sub || '') && a[i + 1] && !/^-/.test(a[i + 1])) {
        const t = stripSpec(a[i + 1], 'npm'); if (t) out.push({ mgr: 'npm', name: t.startsWith('@') ? t.replace(/\/(.+)$/, '/create-$1') : 'create-' + t });
      }
      continue;
    }
    const pipInstall = (from) => {
      const { specs, opts } = argsAfter(a, from, PIP_OPT_WITH_VALUE);
      for (const k of ['-i', '--index-url', '--extra-index-url']) if (opts[k]) out.push({ mgr: 'pip', name: '(registry)', registry: opts[k] });
      for (const sp of specs) add('pip', sp);
      for (const k of ['-r', '--requirement']) if (opts[k]) {
        try { const t = fsSync.readFileSync(pathMod.resolve(root, seg.cwd || '.', opts[k]), 'utf8'); for (const line of t.split('\n').map((l) => l.replace(/#.*/, '').trim()).filter((l) => l && !l.startsWith('-')).slice(0, 40)) add('pip', line); } catch {}
      }
    };
    if (/^(pip|pip3)$/.test(n) && a[1] === 'install') pipInstall(2);
    else if (/^(python3?|py)$/.test(n) && a[1] === '-m' && a[2] === 'pip' && a[3] === 'install') pipInstall(4);
    else if (n === 'uv' && a[1] === 'pip' && a[2] === 'install') pipInstall(3);
    else if (n === 'uv' && a[1] === 'add') pipInstall(2);
    else if ((n === 'poetry' || n === 'pdm') && a[1] === 'add') pipInstall(2);
    else if (n === 'pipx' && /^(install|run)$/.test(a[1] || '')) pipInstall(2);
    else if (n === 'uvx' && a[1]) add('pip', a.slice(1).find((w) => !/^-/.test(w)) || '');
    else if (n === 'uv' && a[1] === 'tool' && /^(install|run)$/.test(a[2] || '')) pipInstall(3);
  }
  return out;
}

// ---------- registry checks (with cache; unreachable = unknown, never ok) ----------
import os from 'node:os';
const NPM_REG = () => (process.env.ULTRON_REGISTRY_NPM || 'https://registry.npmjs.org/').replace(/\/?$/, '/');
const PYPI = () => (process.env.ULTRON_REGISTRY_PYPI || 'https://pypi.org/pypi/').replace(/\/?$/, '/');
const TTL = { ok: 7 * 864e5, warn: 864e5, ask: 864e5, block: 864e5 };
function cacheFile(root) { return pathMod.join(root ? pathMod.join(root, '.ultron', 'cache') : pathMod.join(os.homedir(), '.cache', 'ultron'), 'pkg.json'); }
function readCache(root) { if (process.env.ULTRON_PKG_NO_CACHE) return {}; try { return JSON.parse(fsSync.readFileSync(cacheFile(root), 'utf8')); } catch { return {}; } }
function writeCache(root, c) { if (process.env.ULTRON_PKG_NO_CACHE) return; try { fsSync.mkdirSync(pathMod.dirname(cacheFile(root)), { recursive: true }); fsSync.writeFileSync(cacheFile(root), JSON.stringify(c)); } catch {} }
async function getJson(url, ms, headers = {}) {
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(ms) });
  if (r.status === 404) return { status: 404 };
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return { status: 200, json: await r.json() };
}
export async function checkOne({ mgr, name, registry }, ms = 5000) {
  if (registry) return { name: registry, verdict: 'ask', reason: `installs from a non-default registry (${registry}): confirm you trust it` };
  const famous = nearFamous(name, mgr);
  try {
    if (mgr === 'npm') {
      const enc = name.replace('/', '%2f');
      const r = await getJson(NPM_REG() + enc, ms, { accept: 'application/vnd.npm.install-v1+json' });
      if (r.status === 404) return { name, verdict: 'block', reason: `"${name}" does not exist on npm${famous ? ` (did you mean "${famous}"?)` : ''}: likely a hallucinated name` };
      const versions = Object.keys(r.json.versions || {}).length;
      const latest = (r.json['dist-tags'] || {}).latest; const lv = latest && r.json.versions[latest] || {};
      let weekly = null; try { const d = await getJson(`https://api.npmjs.org/downloads/point/last-week/${name}`, 2500); weekly = d.json && d.json.downloads; } catch {}
      let created = null;
      if (versions <= 3) { try { const full = await getJson(NPM_REG() + enc, ms); created = full.json.time && full.json.time.created; } catch {} }
      const ageDays = created ? (Date.now() - Date.parse(created)) / 864e5 : null;
      if (famous && (weekly === null || weekly < 50_000)) return { name, verdict: 'ask', reason: `"${name}" looks like a typo of the popular "${famous}" (${weekly === null ? 'downloads unknown' : weekly + '/week'})` };
      if (ageDays !== null && ageDays < 30) return { name, verdict: 'ask', reason: `"${name}" was first published ${Math.round(ageDays)} days ago (${versions} version(s)): confirm it is the intended package` };
      if (weekly !== null && weekly < 200) return { name, verdict: 'ask', reason: `"${name}" has only ${weekly} downloads/week: confirm it is the intended package` };
      if (lv.hasInstallScript && (weekly === null || weekly < 10_000) && !TOP_NPM.includes(name)) return { name, verdict: 'ask', reason: `"${name}" runs install scripts and is not widely used${weekly === null ? ' (downloads unknown)' : ''}: confirm it` };
      if (lv.deprecated) return { name, verdict: 'warn', reason: `"${name}@${latest}" is deprecated: ${String(lv.deprecated).slice(0, 120)}` };
      return { name, verdict: 'ok', reason: `${versions} versions${weekly !== null ? `, ${weekly}/week` : ''}${lv.hasInstallScript ? ', has install scripts' : ''}` };
    }
    const r = await getJson(`${PYPI()}${encodeURIComponent(name)}/json`, ms);
    if (r.status === 404) return { name, verdict: 'block', reason: `"${name}" does not exist on PyPI${famous ? ` (did you mean "${famous}"?)` : ''}: likely a hallucinated name` };
    const rel = r.json.releases || {};
    const times = Object.values(rel).flat().map((f) => Date.parse(f.upload_time_iso_8601 || f.upload_time)).filter(Boolean);
    const ageDays = times.length ? (Date.now() - Math.min(...times)) / 864e5 : null;
    if (famous) return { name, verdict: 'ask', reason: `"${name}" looks like a typo of the popular "${famous}"` };
    if (ageDays !== null && ageDays < 30) return { name, verdict: 'ask', reason: `"${name}" was first published ${Math.round(ageDays)} days ago: confirm it is the intended package` };
    if (r.json.info && r.json.info.yanked) return { name, verdict: 'warn', reason: `"${name}" latest release is yanked` };
    return { name, verdict: 'ok', reason: `${Object.keys(rel).length} releases` };
  } catch (e) {
    return { name, verdict: famous ? 'ask' : 'unknown', reason: `registry unreachable (${String(e.message).slice(0, 60)}): "${name}" was NOT verified${famous ? ` and resembles "${famous}"` : ''}` };
  }
}
export async function checkCommand(cmd, { root } = {}) {
  let pk = packagesInCommand(cmd, { root });
  if (root) pk = pk.filter((p) => !(p.npx && [pathMod.join(root, p.cwd || '.', 'node_modules', '.bin', p.name), pathMod.join(root, 'node_modules', '.bin', p.name), pathMod.join(root, 'node_modules', p.name)].some((f) => fsSync.existsSync(f))));
  return checkPackages(pk, { root, limit: 40 });
}
// Check a list of {mgr, name, registry?} with the cache (unknown results are never cached). Bounded concurrency.
export async function checkPackages(list, { root, limit = 200, concurrency = 12 } = {}) {
  const seen = new Set(); const pk = list.filter((p) => p.name && !seen.has(p.mgr + p.name + (p.registry || '')) && seen.add(p.mgr + p.name + (p.registry || ''))).slice(0, limit);
  const cache = readCache(root); const now = Date.now(); let dirty = false;
  const one = async (p) => {
    const k = `${p.mgr}:${p.name}`;
    const c = !p.registry && cache[k];
    if (c && now - c.at < (TTL[c.verdict] || 0)) return { ...c, mgr: p.mgr, cached: true, checkedAt: c.checkedAt || new Date(c.at).toISOString() };
    const r = await checkOne(p);
    if (r.verdict !== 'unknown' && !p.registry) { cache[k] = { ...r, at: now, checkedAt: new Date(now).toISOString() }; dirty = true; }
    return { ...r, mgr: p.mgr, checkedAt: new Date(now).toISOString() };
  };
  const res = []; for (let i = 0; i < pk.length; i += concurrency) res.push(...await Promise.all(pk.slice(i, i + concurrency).map(one)));
  if (dirty) writeCache(root, cache);
  return res;
}

// ---------- CLI ----------
const isMain = process.argv[1] && /pkg\.mjs$/.test(process.argv[1]);
if (isMain) {
  const args = process.argv.slice(2);
  const res = args[0] === '--cmd' ? await checkCommand(args.slice(1).join(' '), { root: process.cwd() }) : await Promise.all(args.slice(1).map((n) => checkOne({ mgr: args[0] === 'pip' ? 'pip' : 'npm', name: n })));
  for (const r of res) console.log(`${r.verdict.toUpperCase().padEnd(5)} ${r.name}: ${r.reason}`);
  console.log(`pkg: ${res.length} checked, ${res.filter((r) => r.verdict === 'block').length} block, ${res.filter((r) => r.verdict === 'ask').length} ask, ${res.filter((r) => r.verdict === 'unknown').length} NOT verified (registry unreachable)`);
  process.exit(res.some((r) => r.verdict === 'block') ? 1 : 0);
}
