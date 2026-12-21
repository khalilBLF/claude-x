#!/usr/bin/env node
// Static pre-release checks. Assistance, NOT a security audit: heuristics with a severity and a confidence each.
// Usage: node preflight.mjs [dir] [--json] [--all] [--no-deps] [--strict] [--no-external]
//   --all      print every group (default: FAIL and WARN groups; INFO counted)
//   --no-deps  skip the registry check of direct dependencies (offline work)
//   --strict   high-severity WARN findings fail too
//   external scanners run when installed (never installed by ultron): gitleaks (secrets, incl. history), semgrep (SAST,
//   config "preflight.semgrepConfig", default auto), osv-scanner (known vulnerabilities in lockfiles). --no-external skips them.
// Suppress a reviewed finding (never blanket without a long reason):
//   inline:  // ultron-ignore S3.xss: content is sanitized by DOMPurify in lib/html.ts
//   file:    .claude/ultron/suppressions.json  [{ "rule": "S3.xss", "path": "src/legal/**", "reason": "static MDX we author", "expires": "2027-01-31" }]
// Exit 1 on any FAIL. Rule ids map to knowledge/checks.md. Full report: .ultron/reports/preflight.json
import fs from 'node:fs';
import path from 'node:path';
import { walk, readPkg, readJsonc, readConfig, runSync, quietEnv, findRoot, readState, isPython, parseArgs, ultronDir, relPath, detectPM, localBin, pythonBin, atomicWrite, KIT_VERSION } from './_lib.mjs';
import { findSecrets, redactText } from './_secrets.mjs';
import { checkPackages } from './pkg.mjs';

const a = parseArgs(process.argv.slice(2), ['json', 'all', 'no-deps', 'strict', 'no-external']);
const root = path.resolve(a._[0] || findRoot());
const TEXT = /\.(js|jsx|ts|tsx|mjs|cjs|json|md|html|css|py|ya?ml|toml|sh|vue|svelte|prisma|sql|rules)$|(^|\/)\.env/i;
const LOCK = /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|poetry\.lock|uv\.lock)$/;
const isEnvReal = (f) => /(^|\/)\.env(\.|$)/.test(f) && !/\.(example|sample|template|dist)$/.test(f);
const isCode = (f) => /\.(jsx?|tsx?|mjs|cjs|vue|svelte|html|py)$/i.test(f);
const isServer = (f) => isCode(f) && !/\.(html|vue|svelte)$/.test(f);
const isUi = (f) => /\.(jsx|tsx|vue|svelte|html)$/i.test(f);
const isPy = (f) => /\.py$/.test(f);
const isTest = (f) => /(\.|\/)(test|spec)s?\.|(^|\/)(__tests__|tests?|e2e|fixtures?|mocks?)\//.test(f);
const isTooling = (f) => /(^|\/)(scripts|\.ultron|\.claude)\//.test(f) || /\.config\.[a-z]+$/.test(f);
const isDoc = (f) => /\.md$/.test(f);
const prod = (f) => isCode(f) && !isTest(f) && !isTooling(f);
const REQ = String.raw`(?:req|request|ctx\.request|c\.req|event)\.(?:query|params|body|args|form|json|files|url|searchParams)`;
const AUTH_TOKENS = /\b(auth\(|getServerSession|getSession|currentUser|requireUser|requireAuth|isAuthenticated|verifyToken|jwt\.verify|clerk|auth\.protect|getUser\(|session\b|Depends\(|login_required|permission_classes|IsAuthenticated|passport\.authenticate|ensureAuth|withAuth|authMiddleware|authorize|bearer)/i;

// rule: [id, severity, confidence, level(FAIL|WARN|INFO|auto), title, regex, applies(file), fix]
// level auto = FAIL when severity is critical/high and confidence high; otherwise WARN.
const RULES = [
  ['S1.public-secret', 'critical', 'high', 'FAIL', 'secret exposed to the browser through a public env var', /(NEXT_PUBLIC|VITE|EXPO_PUBLIC|REACT_APP|PUBLIC)_[A-Z0-9_]*(SECRET|PRIVATE|SERVICE_ROLE|PASSWORD|API_KEY|TOKEN)\b/, (f) => isCode(f) || isEnvReal(f), 'Keep it server-side (no public prefix) and call it from a server route.'],
  ['S1.logged-secret', 'medium', 'medium', 'WARN', 'secret-like value written to logs', /console\.(log|info|debug|warn)\([^)]*\b(password|passwd|token|secret|apiKey|authorization)\b|\b(logger|logging)\.\w+\([^)]*\b(password|token|secret)\b/i, prod, 'Log ids, not credentials.'],
  ['S3.xss', 'high', 'medium', 'WARN', 'raw HTML injection (XSS risk)', /dangerouslySetInnerHTML|v-html=|\.innerHTML\s*=|\.outerHTML\s*=|document\.write\(|insertAdjacentHTML\(|\|\s*safe\b|Markup\(|mark_safe\(|\{\{\{[^}]+\}\}\}/, (f) => isCode(f) && !isTest(f), 'Render text, or sanitize (DOMPurify / bleach) right before inserting.'],
  ['S3.reflected', 'high', 'medium', 'WARN', 'request input written straight into the response', new RegExp(String.raw`res\.(send|write|end)\([^)]*${REQ}|HTMLResponse\([^)]*request\.|return\s+f["'][^"']*\{request\.`), prod, 'Escape output or return JSON.'],
  ['S3.sql', 'critical', 'high', 'FAIL', 'SQL built from strings (injection)', /\$queryRawUnsafe|\$executeRawUnsafe|\b(query|execute|exec|prepare|raw)\(\s*`[^`]*\$\{|\b(query|execute|exec|prepare)\(\s*['"][^'"]*['"]\s*\+|sql\.raw\(\s*`[^`]*\$\{/, prod, 'Use parameters ($1 / ? / tagged sql``).'],
  ['S3.sql', 'critical', 'high', 'FAIL', 'SQL built from f-string/format (injection)', /\.(execute|executemany|raw)\(\s*f["']|\.(execute|raw)\(\s*["'][^"']*["']\s*(%|\.format\()|text\(\s*f["']/, (f) => isPy(f) && !isTest(f), 'Use bound parameters.'],
  ['S3.nosql', 'high', 'medium', 'WARN', 'NoSQL query from raw request input', new RegExp(String.raw`\$where|\.find(One)?\(\s*${REQ}\s*\)`), prod, 'Validate with a schema; never pass request objects as queries.'],
  ['S3.cmd', 'critical', 'medium', 'WARN', 'shell command built from input (command injection)', /subprocess\.\w+\([^)]*shell\s*=\s*True|os\.system\(\s*f["']|os\.popen\(|child_process[^;]*exec(Sync)?\(\s*`[^`]*\$\{|\bexec(Sync)?\(\s*`[^`]*\$\{/, prod, 'Use execFile/spawn with an argument array (shell=False).'],
  ['S3.cmd', 'critical', 'high', 'FAIL', 'request input reaches a shell command', new RegExp(String.raw`exec(Sync)?\([^)]*${REQ}|os\.system\([^)]*request\.|subprocess\.\w+\([^)]*request\.`), prod, 'Never pass request data to a shell; allowlist and use argument arrays.'],
  ['S3.path', 'high', 'medium', 'WARN', 'file path from request input (path traversal)', new RegExp(String.raw`(readFile|readFileSync|createReadStream|sendFile|download|unlink|writeFile)\([^)]*${REQ}|path\.(join|resolve)\([^)]*${REQ}|open\([^)]*request\.(args|form|files|GET|POST)|send_file\([^)]*request\.`), prod, 'Resolve under a base dir and check the result stays inside it.'],
  ['S3.ssrf', 'high', 'medium', 'WARN', 'outbound request to a URL from request input (SSRF)', new RegExp(String.raw`(fetch|axios(\.\w+)?|got|request|http\.get|https\.get|ky)\(\s*${REQ}|requests\.(get|post|put)\([^)]*request\.|httpx\.\w+\([^)]*request\.|urlopen\([^)]*request\.`), prod, 'Allowlist hosts; block private IP ranges; do not follow redirects blindly.'],
  ['S10.redirect', 'medium', 'medium', 'WARN', 'redirect to a URL from request input (open redirect)', new RegExp(String.raw`(res\.redirect|redirect|RedirectResponse|NextResponse\.redirect)\([^)]*${REQ}`), prod, 'Allow only relative paths or an allowlist.'],
  ['S4.cors', 'medium', 'high', 'WARN', 'CORS wildcard', /origin\s*:\s*['"]\*['"]|Access-Control-Allow-Origin['"]?\s*[:,]\s*['"]\*/i, isCode, 'List the real origins.'],
  ['S4.cors', 'high', 'high', 'WARN', 'CORS allows any origin with credentials', /allow_origins\s*=\s*\[\s*["']\*["']\s*\][^)]*allow_credentials\s*=\s*True|allow_credentials\s*=\s*True[^)]*allow_origins\s*=\s*\[\s*["']\*|origin\s*:\s*true[^}]*credentials\s*:\s*true/, isCode, 'Credentials need an explicit origin list.'],
  ['S4.tls', 'high', 'high', 'WARN', 'TLS verification disabled', /verify\s*=\s*False|rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0/, prod, 'Fix the certificate chain instead.'],
  ['S2.jwt', 'critical', 'high', 'FAIL', 'JWT signature checks disabled', /verify_signature["']?\s*:\s*False|algorithms\s*[:=]\s*\[\s*['"]none['"]|ignoreExpiration\s*:\s*true/i, prod, 'Always verify signature, algorithm and expiry.'],
  ['S2.jwt', 'high', 'medium', 'WARN', 'jwt.decode used where verify is needed', /\bjwt\.decode\(/, (f) => prod(f) && !isPy(f), 'Use jwt.verify for anything that grants access.'],
  ['S2.jwt-secret', 'critical', 'high', 'FAIL', 'hard-coded JWT/session secret', /(jwt\.sign|jwt\.encode|jwt\.verify)\([^)]*,\s*['"][^'"]{3,}['"]|(SECRET_KEY|secret)\s*[:=]\s*['"](secret|changeme|dev|test|keyboard cat|your[-_ ]?secret)[^'"]*['"]/i, prod, 'Load it from an env var; rotate it.'],
  ['S2.hash', 'high', 'medium', 'WARN', 'weak hash near password handling', /(createHash\(\s*['"](md5|sha1)['"]\)|hashlib\.(md5|sha1)\()[^\n]*(pass|pwd)|(pass|pwd)[^\n]*(createHash\(\s*['"](md5|sha1)['"]\)|hashlib\.(md5|sha1)\()/i, prod, 'Use bcrypt/argon2/scrypt for passwords.'],
  ['S2.cookie', 'medium', 'medium', 'WARN', 'session cookie without httpOnly/secure', /httpOnly\s*:\s*false|secure\s*:\s*false|SESSION_COOKIE_SECURE\s*=\s*False|SESSION_COOKIE_HTTPONLY\s*=\s*False/, prod, 'httpOnly + secure + sameSite for session cookies.'],
  ['S2.password', 'high', 'medium', 'WARN', 'hard-coded password', /\b(password|passwd|pwd)\s*[:=]\s*['"](?![\s'"]|\$\{|process\.env|<|\*+)[^'"]{4,}['"]/i, (f) => prod(f) && !/\.(html)$/.test(f), 'Move to env / a secrets manager.'],
  ['S4.debug', 'medium', 'high', 'WARN', 'debug mode on (stack traces exposed)', /^\s*DEBUG\s*=\s*True\b|app\.run\([^)]*debug\s*=\s*True|FLASK_DEBUG\s*=\s*1/, (f) => isPy(f) || isEnvReal(f), 'Off in production (read it from env).'],
  ['S4.leak', 'medium', 'medium', 'WARN', 'error details returned to the client', /(json|send)\(\s*\{[^}]*\b(err|error|e)\.(stack|message)\b|traceback\.format_exc\(\)|detail\s*=\s*str\(e\)/, prod, 'Log the details; return a generic message with an error id.'],
  ['S8.deserialize', 'high', 'medium', 'WARN', 'unsafe deserialization', /\bpickle\.loads?\(|yaml\.load\((?![^)]*SafeLoader)|\bunserialize\(|node-serialize|marshal\.loads\(/, (f) => isCode(f) && !isTest(f), 'Use JSON or a safe loader.'],
  ['S8.eval', 'high', 'medium', 'WARN', 'eval / new Function', /\beval\s*\(|new Function\s*\(/, prod, 'Remove dynamic code execution.'],
  ['S9.db', 'critical', 'high', 'FAIL', 'database rules allow everyone', /allow\s+(read|write|read,\s*write)\s*:\s*if\s+true|"\.(read|write)"\s*:\s*true/, (f) => /\.rules$|firebase|firestore|database\.rules\.json$/.test(f), 'Require request.auth and ownership checks.'],
  ['S9.service-role', 'critical', 'high', 'FAIL', 'service-role key used in client code', /service_role|SERVICE_ROLE_KEY|supabaseAdmin/, (f) => isUi(f) && !isTest(f), 'Admin keys only in server code.'],
  ['S5.payments', 'high', 'medium', 'WARN', 'price/amount taken from the client', new RegExp(String.raw`(amount|price|total|unit_amount)\s*:\s*${REQ}|(amount|price|total)\s*=\s*(body|data|payload|request\.json\(\))\.(amount|price|total)`), prod, 'Compute totals on the server from your own prices.'],
  ['S11.ai-browser', 'critical', 'high', 'FAIL', 'AI SDK used directly in the browser (key exposure)', /dangerouslyAllowBrowser\s*:\s*true/, isCode, 'Proxy AI calls through a server route.'],
  ['D.lorem', 'medium', 'high', 'FAIL', 'Lorem ipsum', /lorem ipsum/i, (f) => isCode(f) && !isTest(f), 'Real copy (knowledge/design.md).'],
  ['D.todo', 'low', 'high', 'INFO', 'TODO/FIXME left', /\b(TODO|FIXME|XXX|HACK)\b/, prod, 'Finish or move to HANDOFF.md.'],
  ['D.placeholder-img', 'low', 'high', 'WARN', 'placeholder image service', /via\.placeholder|placehold\.(co|it)|placeholder\.com|dummyimage\.com/i, isCode, 'Real or generated assets.'],
  ['D.dead-link', 'low', 'high', 'WARN', 'dead link href="#"', /href\s*=\s*["']#["']/, isUi, 'Link somewhere or use a button.'],
  ['D.localhost', 'medium', 'high', 'WARN', 'hard-coded localhost URL (breaks in production)', /https?:\/\/(localhost|127\.0\.0\.1):\d+/, prod, 'Use relative URLs or an env var.'],
  ['A11Y.alt', 'medium', 'high', 'WARN', '<img> without alt', /<img\b(?![^>]*\balt=)[^>]*>/i, isUi, 'alt text, or alt="" if decorative.'],
  ['RTL.spacing', 'low', 'high', 'WARN', 'physical spacing class (use ms/me/ps/pe/start/end)', /class(Name)?\s*=\s*[{"'`][^"'`]*\b(ml|mr|pl|pr|left|right)-(\d|\[|auto|px|full)/, isUi, 'Logical properties flip with dir.'],
  ['RTL.align', 'low', 'high', 'WARN', 'text-left/right (use text-start/end)', /class(Name)?\s*=\s*[{"'`][^"'`]*\btext-(left|right)\b/, isUi, 'text-start / text-end.'],
];
const SEV = { critical: 4, high: 3, medium: 2, low: 1, info: 0 };
const levelOf = (sev, conf, lvl) => (lvl && lvl !== 'auto' ? lvl : SEV[sev] >= 3 && conf === 'high' ? 'FAIL' : 'WARN');

// ---------- suppressions ----------
const supFile = ['.claude/ultron/suppressions.json', '.ultron/suppressions.json'].map((f) => path.join(root, f)).find((f) => fs.existsSync(f));
const supRaw = supFile ? readJsonc(supFile) : null;
const SUP = []; const supNotes = [];
const globRe = (g) => new RegExp('^' + String(g).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/?/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*') + '$');
if (supFile && !supRaw) supNotes.push(`suppressions file is not valid JSON: ${relPath(root, supFile)} (no suppression applied)`);
for (const [i, s] of (Array.isArray(supRaw) ? supRaw : (supRaw && supRaw.suppressions) || []).entries()) {
  const blanket = !s.path || /^\*{1,2}(\/\*{0,2})?$/.test(s.path);
  if (!s.rule) supNotes.push(`suppression #${i + 1} ignored: no rule`);
  else if (!s.reason || String(s.reason).trim().length < 10) supNotes.push(`suppression #${i + 1} (${s.rule}) ignored: needs a reason of 10+ characters`);
  else if (blanket && String(s.reason).trim().length < 40) supNotes.push(`suppression #${i + 1} (${s.rule}) ignored: a project-wide suppression needs a path, or a reason of 40+ characters`);
  else if (s.expires && Date.parse(s.expires) < Date.now()) supNotes.push(`suppression #${i + 1} (${s.rule}) expired ${s.expires}: findings are reported again`);
  else SUP.push({ ...s, re: blanket ? /.*/ : globRe(s.path), used: 0 });
}
const suppressed = (rule, file, lineText, prevLine) => {
  const inl = `${prevLine || ''}\n${lineText || ''}`.match(/ultron-ignore\s+([\w.-]+)\s*[:,-]\s*(.{10,})/);
  if (inl && (rule === inl[1] || rule.startsWith(inl[1] + '.'))) return `inline: ${inl[2].trim().slice(0, 60)}`;
  const s = SUP.find((x) => (rule === x.rule || rule.startsWith(x.rule + '.')) && x.re.test(file || '.'));
  if (s) { s.used++; return s.reason; }
  return null;
};

// ---------- findings ----------
const groups = new Map(); const notRun = []; const done = []; let nSuppressed = 0;
function add(rule, sev, conf, lvl, title, file, line, evidence, fix, lineText, prevLine) {
  const why = suppressed(rule, file, lineText, prevLine);
  if (why) { nSuppressed++; return; }
  const level = levelOf(sev, conf, lvl);
  const k = rule + '|' + title;
  if (!groups.has(k)) groups.set(k, { rule, severity: sev, confidence: conf, level, title, fix: fix || '', locs: [], status: 'unverified' });
  const g = groups.get(k);
  if (g.locs.length < 50) g.locs.push({ file, line: line || null, evidence: evidence ? redactText(String(evidence)).trim().slice(0, 140) : null });
}
let files = 0, arabicUi = false, hasDir = false;
const envUsed = new Set(); const proj = { sensitiveRoutes: [], aiCalls: [], webhooks: [], mutating: [], uploads: [] };
const PLACEHOLDER = /(password|passwd|pass|pwd|user(name)?|changeme|example|xxx+|secret|\$\{|<[^>]+>|\*{3,})@|:(password|pass|pwd|secret|changeme|xxx+|\*{3,}|\$\{[^}]*\})@/i;
walk(root, (p, rel) => {
  if (!TEXT.test(rel) || LOCK.test(rel)) return;
  let txt; try { const st = fs.statSync(p); if (st.size > 1_500_000) return; txt = fs.readFileSync(p, 'utf8'); } catch { return; }
  files++;
  const lines = txt.split('\n');
  if (isUi(rel)) { if (/[؀-ۿ]{3,}/.test(txt)) arabicUi = true; if (/\bdir\s*[=:]\s*[{"'`]/.test(txt) || /documentElement\.dir/.test(txt)) hasDir = true; }
  if (isCode(rel) || /\.json$/.test(rel)) {
    if (/\bdir\s*[=:]\s*[{"'`]/.test(txt)) hasDir = true;
    for (const m of txt.matchAll(/process\.env\.([A-Z][A-Z0-9_]+)|import\.meta\.env\.([A-Z][A-Z0-9_]+)|os\.(?:environ\.get|getenv)\(\s*["']([A-Z][A-Z0-9_]+)|os\.environ\[\s*["']([A-Z][A-Z0-9_]+)/g)) envUsed.add(m[1] || m[2] || m[3] || m[4]);
  }
  // secrets (shared detector with the hooks' redaction)
  if (!isEnvReal(rel) && !/\.(example|sample|template)$/.test(rel)) {
    const starts = [0]; for (let i = 0; i < txt.length; i++) if (txt[i] === '\n') starts.push(i + 1);
    const lineOf = (idx) => { let lo = 0, hi = starts.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= idx) lo = mid; else hi = mid - 1; } return lo + 1; };
    for (const h of findSecrets(txt)) {
      const ln = lineOf(h.index); const lt = lines[ln - 1] || '';
      if (h.type === 'url-credentials') { if (!PLACEHOLDER.test(lt) && !isDoc(rel) && !isTest(rel)) add('S1.secret', 'high', 'medium', 'WARN', 'credentials inside a URL', rel, ln, lt, 'Move the password to an env var.', lt, lines[ln - 2]); continue; }
      if (h.type === 'env-secret' || h.type === 'inline-secret') { if (isCode(rel) && !isTest(rel) && !/process\.env|os\.environ|getenv|\$\{/.test(lt) && !PLACEHOLDER.test(lt.replace(/=\s*["']?/, ':') + '@')) add('S1.secret', 'high', 'medium', 'WARN', 'hard-coded credential-like value', rel, ln, lt, 'Load it from the environment.', lt, lines[ln - 2]); continue; }
      if (isTest(rel) && /test_|_test|fake|dummy|example/i.test(lt)) continue;
      add('S1.secret', 'critical', 'high', 'FAIL', `secret in source (${h.type})`, rel, ln, lt, 'Remove it, load it from env, and ROTATE the key: it is compromised once committed.', lt, lines[ln - 2]);
    }
  }
  if (isCode(rel) && /^\s*['"]use client['"]/.test(txt) && /from\s+['"](node:)?(fs|child_process|crypto|net|sqlite)['"]|from\s+['"][^'"]*(\/db|\/prisma|server-only|\/server\/)[^'"]*['"]/.test(txt)) add('S3.client-server', 'medium', 'medium', 'WARN', 'client component imports a server-only module', rel, null, null, 'Move the access into a server action or route.');
  for (const [id, sev, conf, lvl, title, re, ok, fix] of RULES) {
    if (!ok(rel)) continue;
    for (let i = 0; i < lines.length; i++) if (lines[i].length < 2000 && re.test(lines[i])) add(id, sev, conf, lvl, title, rel, i + 1, lines[i], fix, lines[i], lines[i - 1]);
  }
  // project-level signals
  if (isServer(rel) && !isTest(rel)) {
    const route = rel.replace(/\\/g, '/');
    if (/(log-?in|sign-?in|sign-?up|register|otp|password|reset|verify|auth|token)/i.test(route) && /(api|routes?|server|views|controllers?)\//i.test(route)) proj.sensitiveRoutes.push(rel);
    if (/\b(openai|anthropic|@google\/generative-ai|groq|mistral)\b|chat\.completions|messages\.create\(|generateContent\(/.test(txt) && !/\.d\.ts$/.test(rel)) proj.aiCalls.push(rel);
    if (/webhook/i.test(route) || /webhook/i.test(txt.slice(0, 4000)) && /(app|router)\.(post|all)\(|export\s+(async\s+)?function\s+POST/.test(txt)) proj.webhooks.push([rel, txt]);
    const mutating = /export\s+(async\s+)?function\s+(POST|PUT|PATCH|DELETE)\b|export\s+const\s+(POST|PUT|PATCH|DELETE)\s*=|(app|router)\.(post|put|patch|delete)\(|@(app|router)\.(post|put|patch|delete)\(|['"]use server['"]/;
    if (mutating.test(txt) && !AUTH_TOKENS.test(txt)) proj.mutating.push(rel);
    if (/\bmulter\(|formidable\(|busboy|UploadFile|request\.files|FileField|upload\.(single|array|fields)\(/.test(txt)) proj.uploads.push([rel, txt]);
  }
});
if (arabicUi && !hasDir) add('RTL.dir', 'medium', 'high', 'WARN', 'Arabic UI text but no dir attribute anywhere (set <html dir="rtl">)', '.', null, null, 'Set dir on <html>.');

const has = (f) => fs.existsSync(path.join(root, f));
const read = (f) => { try { return fs.readFileSync(path.join(root, f), 'utf8'); } catch { return ''; } };
const pkg = has('package.json') ? readPkg(root) : null;
const deps = pkg ? { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) } : {};
const depNames = Object.keys(deps);
const hasDep = (re) => depNames.some((n) => re.test(n)) || re.test(read('requirements.txt')) || re.test(read('pyproject.toml'));

// rate limiting, headers, webhooks, authz, uploads (project-level heuristics, low/medium confidence)
const RL = /express-rate-limit|rate-limiter-flexible|@upstash\/ratelimit|slowapi|django-ratelimit|flask-limiter|flask_limiter|@nestjs\/throttler|hono-rate-limiter|limiter|@arcjet|express-slow-down/i;
if ((proj.sensitiveRoutes.length || proj.aiCalls.length) && !hasDep(RL)) add('S12.rate-limit', 'medium', 'medium', 'WARN', `no rate limiting found for ${[proj.sensitiveRoutes.length ? 'auth' : '', proj.aiCalls.length ? 'AI' : ''].filter(Boolean).join(' and ')} endpoints (brute force / cost abuse)`, [...proj.sensitiveRoutes, ...proj.aiCalls][0], null, null, 'Limit per IP and per account (e.g. 5 logins/min, AI calls per user per day).');
for (const [rel, txt] of proj.webhooks) if (!/constructEvent|verifySignature|verify_signature|createHmac|hmac\.|compare_digest|timingSafeEqual|svix|Webhook\(|x-hub-signature|stripe-signature|validateRequest/i.test(txt)) add('S13.webhook', 'high', 'medium', 'WARN', 'webhook handler without signature verification', rel, null, null, 'Verify the provider signature on the raw body before trusting the event.');
for (const rel of proj.mutating.slice(0, 20)) add('S10.authz', 'high', 'low', 'WARN', 'state-changing handler with no visible auth check (verify it is meant to be public)', rel, null, null, 'Check the session and ownership (user can only change their own records).');
for (const [rel, txt] of proj.uploads) {
  if (/multer\(/.test(txt) && !/limits\s*:/.test(txt)) add('S14.upload', 'medium', 'medium', 'WARN', 'upload without size limits', rel, null, null, 'Set limits.fileSize and a fileFilter on type.');
  if (/\.save\([^)]*filename/.test(txt) && !/secure_filename/.test(txt)) add('S14.upload', 'high', 'medium', 'WARN', 'uploaded file saved under the client-supplied name', rel, null, null, 'Generate the name server-side (or secure_filename) and store outside the web root.');
}
const nextCfg = ['next.config.ts', 'next.config.mjs', 'next.config.js'].map(read).join('\n');
if (pkg && /\bnext\b/.test(JSON.stringify(deps)) && !/headers\s*\(|Content-Security-Policy|X-Frame-Options/i.test(nextCfg + read('middleware.ts') + read('src/middleware.ts') + read('proxy.ts') + read('src/proxy.ts'))) add('S4.headers', 'low', 'medium', 'INFO', 'no security headers configured (CSP, frame-ancestors, nosniff)', 'next.config', null, null, 'Add headers() in next.config (see knowledge/checks.md S4).');
if (pkg && /express/.test(JSON.stringify(deps)) && !hasDep(/^helmet$/)) add('S4.headers', 'low', 'medium', 'INFO', 'Express without helmet (security headers)', 'package.json', null, null, 'app.use(helmet()).');

// env and DoD hygiene
if (!/^\s*\*?\.env/m.test(read('.gitignore'))) add('S1.gitignore', 'high', 'high', 'FAIL', '.env not in .gitignore', '.gitignore', null, null, 'Add .env* (keep .env.example).');
const realEnv = ['.env', '.env.local', '.env.production', '.env.development'].filter(has);
const example = ['.env.example', '.env.sample'].find(has);
if ((realEnv.length || envUsed.size) && !example) add('S1.env-example', 'medium', 'high', envUsed.size ? 'FAIL' : 'WARN', 'missing .env.example (names only, no values)', '.', null, null, 'List every variable name with an empty or fake value.');
if (example) {
  const names = new Set([...read(example).matchAll(/^\s*([A-Z][A-Z0-9_]*)\s*=/gm)].map((m) => m[1]));
  const ignore = /^(NODE_ENV|PORT|CI|VERCEL|VERCEL_\w+|NEXT_RUNTIME|npm_\w+|HOME|PATH|PYTHONPATH)$/;
  const missing = [...envUsed].filter((k) => !names.has(k) && !ignore.test(k));
  if (missing.length) add('S1.env-example', 'low', 'high', 'WARN', `env vars used but not in ${example}: ${missing.slice(0, 6).join(', ')}`, example, null, null, 'Document every variable.');
  for (const h of findSecrets(read(example))) if (!['env-secret', 'inline-secret', 'url-credentials'].includes(h.type)) add('S1.secret', 'critical', 'high', 'FAIL', `real secret inside ${example}`, example, null, null, 'Replace with a fake value and rotate the key.');
}
if (!has('README.md')) add('DoD.readme', 'medium', 'high', 'FAIL', 'missing README.md', '.', null, null, 'templates/README.template.md.');
if (has('package.json') && !pkg) add('DoD.pkg', 'high', 'high', 'FAIL', 'package.json is not valid JSON', 'package.json');
if (pkg && !(pkg.scripts && (pkg.scripts.dev || pkg.scripts.start))) add('DoD.start', 'medium', 'high', 'FAIL', 'no "dev" or "start" script (one command must start it)', 'package.json');
if (has('.git')) {
  const tracked = runSync('git', ['ls-files', '--', '.env', '.env.local', '.env.production', '.env.development', '*.pem', '*.key', '*.p12', 'id_rsa', 'id_ed25519', '*.tfstate', 'credentials.json'], { cwd: root });
  if (tracked.status === 0 && tracked.stdout.trim()) { add('S1.tracked', 'critical', 'high', 'FAIL', 'secret file tracked by git (untrack + rotate)', tracked.stdout.trim().split('\n').join(','), null, null, 'git rm --cached <file>, add to .gitignore, rotate the values.'); groups.get('S1.tracked|secret file tracked by git (untrack + rotate)').status = 'confirmed'; }
  const h = runSync('git', ['log', '--all', '-p', '--max-count=200', '--no-color', '--', '.', ':(exclude)*lock*'], { cwd: root, timeout: 60_000 });
  if (h.status === 0) { done.push('git-history (last 200 commits)'); const s = findSecrets(h.stdout.split('\n').filter((l) => l.startsWith('+')).join('\n')).filter((x) => !['env-secret', 'inline-secret', 'url-credentials'].includes(x.type)); if (s.length) add('S1.history', 'critical', 'high', 'FAIL', `secret in git history (${[...new Set(s.map((x) => x.type))].join(', ')}): ROTATE the key; deleting the commit is not enough`, '.git', null, null, 'Rotate first; then rewrite history only if the user approves.'); }
  else notRun.push('git-history (git log failed)');
}

// integrity: did the work weaken the quality bar since install (or the last commit)?
if (has('.git')) {
  const base = (readState(root).baselineSha) || 'HEAD';
  const d = runSync('git', ['diff', '--unified=0', '--no-color', base, '--', '.', ':(exclude)*lock*', ':(exclude).claude/*', ':(exclude)CLAUDE.md'], { cwd: root });
  if (d.status === 0 && d.stdout) {
    let file = '';
    // Same scope as the edit hook: per language, silencers only in their comment form, test checks only in test files,
    // never in docs or probe catalogs (they quote these patterns), and not inside strings or prose comments.
    const isTestF = (f) => /(\.|\/)(test|spec)s?\.[a-z]+$|(^|\/)(__tests__|tests?|e2e)\/|(^|\/)test_[^/]+\.py$|_test\.(py|go)$/.test(f);
    const strip = (l, js) => l.replace(js ? /\/\/.*$|\/\*.*?\*\/|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g : /#.*$|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"/g, ' ');
    for (const line of d.stdout.split('\n')) {
      if (line.startsWith('+++ ')) { file = line.slice(6); continue; }
      if (!line.startsWith('+') || line.startsWith('+++')) continue;
      const t = line.slice(1); const JSF = /\.(m?[jt]sx?|c[jt]s|vue|svelte|astro)$/i.test(file), PYF = /\.pyi?$/i.test(file);
      if ((!JSF && !PYF) || /(^|\/)probes\.json$/.test(file)) continue;
      const c = strip(t, JSF); const hits = [];
      if (isTestF(file) && /\b(it|test|describe)\.(only|skip)\(|\bx(it|describe|test)\(|@pytest\.mark\.skip|\.todo\(/.test(c)) hits.push('test skipped/focused');
      if (JSF ? /(\/\/|\/\*|<!--)\s*(@ts-ignore|@ts-nocheck|eslint-disable)\b/.test(t) || (/\.(m?tsx?|cts|vue|svelte|astro)$/i.test(file) && /\bas\s+any\b(?!\s+(?!as\b)[A-Za-z_$])/.test(c)) : /#\s*(type:\s*ignore|noqa)\b/.test(t)) hits.push('check silenced');
      if (isTestF(file) && /expect\(\s*true\s*\)|assert\s+True\b/.test(c)) hits.push('always-true assertion');
      for (const label of hits) add('I1', 'medium', 'high', 'WARN', `integrity: ${label} since ${base === 'HEAD' ? 'last commit' : 'ultron install'}`, file, null, t, 'Explain in DECISIONS.md or revert.');
    }
    const del = runSync('git', ['diff', '--name-only', '--diff-filter=D', base, '--', '.', ':(exclude).claude/*'], { cwd: root });
    for (const f of (del.stdout || '').split('\n').filter((x) => /(\.|\/)(test|spec)s?\.|(^|\/)tests?\/|test_[^/]+\.py$/.test(x))) add('I1', 'high', 'high', 'FAIL', 'integrity: test file deleted (explain in DECISIONS.md or restore it)', f);
  }
}

// ---------- supply chain (OWASP A03:2025) ----------
const supply = { lockfile: null, ranges: [], sources: [], registries: [], installScripts: [], deps: { checked: 0, missing: [], ask: [], deprecated: [], notVerified: [] }, audit: null };
const PM = detectPM(root);
const lockName = ['pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb', 'package-lock.json'].find(has);
if (pkg && depNames.length) {
  supply.lockfile = lockName || null;
  if (!lockName) add('S6.lockfile', 'high', 'high', 'FAIL', 'no lockfile: installs are not reproducible', 'package.json', null, null, `Run ${PM.pm} install and commit the lockfile.`);
  else if (lockName === 'package-lock.json') {
    const lock = readJsonc(path.join(root, lockName));
    const top = lock && lock.packages && lock.packages[''];
    if (top) { const inLock = { ...(top.dependencies || {}), ...(top.devDependencies || {}) }; const drift = depNames.filter((n) => inLock[n] !== deps[n]); if (drift.length) add('S6.lock-drift', 'medium', 'high', 'WARN', `lockfile out of sync with package.json: ${drift.slice(0, 5).join(', ')}`, lockName, null, null, 'npm install (do not hand-edit the lockfile).'); }
    if (lock && lock.packages) {
      const hosts = new Set(); for (const [k, v] of Object.entries(lock.packages)) { if (v.resolved) { try { const h = new URL(v.resolved).host; if (!/^registry\.(npmjs\.org|yarnpkg\.com)$/.test(h)) hosts.add(h); } catch {} } if (v.hasInstallScript && k) supply.installScripts.push(k.replace(/^.*node_modules\//, '')); }
      supply.registries.push(...hosts);
    }
  } else {
    const txt = read(lockName); if (lockName !== 'bun.lockb') { const missing = depNames.filter((n) => !txt.includes(n)); if (missing.length) add('S6.lock-drift', 'medium', 'medium', 'WARN', `dependencies missing from ${lockName}: ${missing.slice(0, 5).join(', ')}`, lockName, null, null, `${PM.pm} install`); }
  }
  for (const [n, v] of Object.entries(deps)) {
    const s = String(v).trim();
    if (/^(git\+|git:|https?:|github:|gitlab:|bitbucket:|file:\.\.)/.test(s)) supply.sources.push(`${n}: ${s}`);
    else if (/^(\*|latest|x|)$/.test(s) || (/>=?\s*\d/.test(s) && !/</.test(s))) supply.ranges.push(`${n}: "${s}"`);
  }
  for (const s of supply.sources) add('S6.source', 'medium', 'high', 'WARN', 'dependency from a non-registry source (pin a commit, prefer the registry)', 'package.json', null, s);
  if (supply.ranges.length) add('S6.range', 'medium', 'high', 'WARN', `unbounded version range: ${supply.ranges.slice(0, 4).join(', ')}`, 'package.json', null, null, 'Use ^x.y.z and rely on the lockfile.');
}
for (const l of read('.npmrc').split('\n')) { const m = l.match(/^\s*(@[\w-]+:)?registry\s*=\s*(\S+)/); if (m && !/registry\.(npmjs\.org|yarnpkg\.com)/.test(m[2])) supply.registries.push(`${m[1] || ''}${m[2]}`); }
const reqTxt = read('requirements.txt');
if (/--extra-index-url/.test(reqTxt)) add('S6.registry', 'high', 'high', 'WARN', 'requirements.txt uses --extra-index-url (dependency confusion risk)', 'requirements.txt', null, null, 'Use a single --index-url that proxies PyPI, or pin hashes.');
for (const m of reqTxt.matchAll(/--index-url\s+(\S+)/g)) supply.registries.push(m[1]);
if (supply.registries.length) add('S6.registry', 'medium', 'medium', 'WARN', `packages come from non-default registries: ${[...new Set(supply.registries)].slice(0, 3).join(', ')}`, '.npmrc / lockfile', null, null, 'Confirm each registry is yours and trusted.');
if (isPython(root) && has('requirements.txt') && /^(?!\s*#)(?!-)[A-Za-z0-9_.\[\]-]+\s*$/m.test(reqTxt)) add('S6.pin', 'medium', 'high', 'WARN', 'unpinned Python requirements (use ==, or a lock: uv.lock/poetry.lock)', 'requirements.txt');
const KNOWN_SCRIPTS = /^(esbuild|@esbuild\/.*|sharp|@img\/.*|@swc\/.*|unrs-resolver|@unrs\/.*|fsevents|bcrypt|argon2|canvas|sqlite3|better-sqlite3|prisma|@prisma\/.*|puppeteer|playwright.*|core-js|protobufjs|node-gyp-build|msw|husky|lefthook|nx|@parcel\/watcher|@tailwindcss\/oxide.*|lightningcss.*|@biomejs\/.*|turbo|re2|cpu-features|ssh2|electron|deasync|@sentry\/cli|bufferutil|utf-8-validate|workerd|@next\/swc.*)$/;
const oddScripts = supply.installScripts.filter((n) => !KNOWN_SCRIPTS.test(n));
if (oddScripts.length) add('S6.install-script', 'medium', 'medium', 'WARN', `packages that run install scripts (review them): ${oddScripts.slice(0, 6).join(', ')}${oddScripts.length > 6 ? ` +${oddScripts.length - 6}` : ''}`, lockName || 'package.json', null, null, 'Check each one is expected; consider npm config ignore-scripts with an allowlist.');

// registry check of direct dependencies (hallucinated / typo / brand-new / deprecated). Unreachable = NOT verified.
if (!a['no-deps']) {
  const list = depNames.filter((n) => !/^(git|file|link|workspace|https?):/.test(String(deps[n]))).map((name) => ({ mgr: 'npm', name }));
  const pyReq = [...reqTxt.matchAll(/^\s*([A-Za-z0-9][A-Za-z0-9_.-]*)/gm)].map((m) => m[1]).filter((n) => !/^(-|git\+)/.test(n));
  const pyProj = (read('pyproject.toml').match(/dependencies\s*=\s*\[([\s\S]*?)\]/) || [])[1] || '';
  const py = [...pyReq, ...[...pyProj.matchAll(/["']([A-Za-z0-9][A-Za-z0-9_.-]*)/g)].map((m) => m[1])].map((name) => ({ mgr: 'pip', name }));
  if (list.length + py.length) {
    const res = await checkPackages([...list, ...py], { root, limit: 150 });
    supply.deps.checked = res.length;
    for (const r of res) {
      if (r.verdict === 'block') { supply.deps.missing.push(r.name); add('S6.dep-missing', 'critical', 'high', 'FAIL', 'dependency does not exist on the registry (hallucinated or removed name)', 'package.json', null, r.reason, 'Remove it or replace it with the real package.'); }
      else if (r.verdict === 'ask') { supply.deps.ask.push(`${r.name}: ${r.reason}`); add('S6.dep-suspicious', 'high', 'medium', 'WARN', 'dependency needs a human look (typo-like, brand-new, rarely used or unusual install script)', 'package.json', null, r.reason, 'Confirm it is the intended package.'); }
      else if (r.verdict === 'warn') { supply.deps.deprecated.push(r.name); add('S6.dep-deprecated', 'low', 'high', 'INFO', 'deprecated or yanked dependency', 'package.json', null, r.reason, 'Plan a replacement.'); }
      else if (r.verdict === 'unknown') supply.deps.notVerified.push(r.name);
    }
    if (supply.deps.notVerified.length) notRun.push(`registry check for ${supply.deps.notVerified.length} dependency(ies) (registry unreachable: NOT verified)`);
    else done.push(`registry check of ${res.length} direct dependencies`);
  }
} else notRun.push('dependency registry check (--no-deps)');

// known vulnerabilities via the ecosystem's own tool (never installed by ultron)
if (pkg && depNames.length) {
  const auditCmd = PM.pm === 'pnpm' ? ['pnpm', ['audit', '--prod', '--json']] : PM.pm === 'npm' && has('package-lock.json') ? ['npm', ['audit', '--omit=dev', '--json']] : null;
  if (!auditCmd) notRun.push(`vulnerability audit (${PM.pm}: no supported audit for this lockfile; run "${PM.pm === 'yarn' ? 'yarn npm audit' : PM.pm === 'bun' ? 'bun pm scan' : PM.pm + ' audit'}" manually)`);
  else {
    const r = runSync(auditCmd[0], auditCmd[1], { cwd: root, env: quietEnv(), timeout: 120_000 });
    let v = null; try { const j = JSON.parse(r.stdout || '{}'); v = (j.metadata && j.metadata.vulnerabilities) || null; } catch {}
    if (!v) notRun.push(`${auditCmd[0]} audit (no data: offline or registry refused)`);
    else {
      supply.audit = { tool: `${auditCmd[0]} audit`, ...v }; done.push(`${auditCmd[0]} audit`);
      const n = (v.high || 0) + (v.critical || 0);
      if (n) add('S6.vuln', 'high', 'high', 'FAIL', `${auditCmd[0]} audit: ${v.critical || 0} critical, ${v.high || 0} high in production deps`, lockName || 'package.json', null, null, `${auditCmd[0]} audit fix, upgrade, or justify in DECISIONS.md with a suppression.`);
      if (v.moderate) add('S6.vuln', 'medium', 'high', 'INFO', `${auditCmd[0]} audit: ${v.moderate} moderate`, lockName || 'package.json');
    }
  }
}
if (isPython(root)) {
  const venvBin = (b) => [path.join(root, '.venv', 'bin', b), path.join(root, 'venv', 'bin', b), path.join(root, '.venv', 'Scripts', b + '.exe')].find((f) => fs.existsSync(f));
  const pa = venvBin('pip-audit') || (runSync('pip-audit', ['--version'], { timeout: 10_000 }).status === 0 ? 'pip-audit' : null);
  if (!pa) notRun.push('pip-audit (not installed; ultron does not install scanners: pip install pip-audit if you want it)');
  else {
    const args = has('requirements.txt') ? ['-r', 'requirements.txt', '-f', 'json'] : ['-f', 'json'];
    const r = runSync(pa, args, { cwd: root, timeout: 180_000 });
    let j = null; try { j = JSON.parse(r.stdout); } catch {}
    if (!j) notRun.push('pip-audit (no data: offline?)');
    else { const vulns = (j.dependencies || j).filter((d) => (d.vulns || []).length); supply.audit = { tool: 'pip-audit', vulnerable: vulns.length }; done.push('pip-audit'); if (vulns.length) add('S6.vuln', 'high', 'high', 'FAIL', `pip-audit: ${vulns.length} vulnerable package(s): ${vulns.slice(0, 4).map((d) => d.name).join(', ')}`, 'requirements.txt', null, null, 'Upgrade to a fixed version.'); }
  }
}

// ---------- report ----------
// One line, one verdict per rule family: a FAIL hides a WARN of the same rule family on the same line.
const failAt = new Set(); for (const g of groups.values()) if (g.level === 'FAIL') for (const l of g.locs) if (l.line) failAt.add(`${g.rule.split('.')[0]}|${l.file}|${l.line}`);
for (const [k, g] of groups) if (g.level !== 'FAIL') { g.locs = g.locs.filter((l) => !(l.line && failAt.has(`${g.rule.split('.')[0]}|${l.file}|${l.line}`))); if (!g.locs.length) groups.delete(k); }
const order = { FAIL: 0, WARN: 1, INFO: 2 };
// ---------- external scanners: real tools when installed (ultron never installs them) ----------
if (!a['no-external']) {
  const pcfg = (readConfig(root).preflight) || {};
  const have = (bin, args) => runSync(bin, args, { timeout: 15_000 }).status === 0;
  const reportDir = ultronDir(root, 'reports');
  const relIn = (f) => { const r = path.isAbsolute(f) ? path.relative(root, f) : f; return r.replace(/\\/g, '/'); };
  // gitleaks: secrets in files and git history (values redacted in its report)
  if (have('gitleaks', ['version'])) {
    const out = path.join(reportDir, 'gitleaks.json');
    const r = runSync('gitleaks', ['detect', '--source', root, '--no-banner', '--redact', '--report-format', 'json', '--report-path', out, '--exit-code', '0', ...(fs.existsSync(path.join(root, '.git')) ? [] : ['--no-git'])], { cwd: root, timeout: 300_000 });
    let j = null; try { j = JSON.parse(fs.readFileSync(out, 'utf8')); } catch {}
    if (r.status !== 0 || !Array.isArray(j)) notRun.push(`gitleaks (failed: ${String(r.stderr || r.error || '').split('\n')[0].slice(0, 80)})`);
    else { done.push(`gitleaks (${j.length} finding(s))`); for (const f of j.slice(0, 50)) add('X.gitleaks', 'critical', 'high', 'FAIL', `gitleaks: ${f.Description || f.RuleID}${f.Commit ? ' (in git history: rotate the key)' : ''}`, relIn(f.File || '?'), f.StartLine || null, `rule ${f.RuleID}${f.Commit ? ` · commit ${String(f.Commit).slice(0, 7)}` : ''} (value redacted)`, 'Rotate the secret, then move it to an environment variable.'); }
  } else notRun.push('gitleaks (not installed)');
  // semgrep: static analysis rules
  if (have('semgrep', ['--version'])) {
    const r = runSync('semgrep', ['scan', '--config', pcfg.semgrepConfig || 'auto', '--json', '--quiet', '--timeout', '60', '--exclude', 'node_modules', '--exclude', '.ultron', root], { cwd: root, timeout: 600_000, maxBuffer: 256 * 1024 * 1024 });
    let j = null; try { j = JSON.parse(r.stdout); } catch {}
    if (!j || !Array.isArray(j.results)) notRun.push(`semgrep (no data: ${String(r.stderr || '').split('\n').find((l) => l.trim()) || 'offline or rules unavailable'})`.slice(0, 160));
    else {
      done.push(`semgrep (${j.results.length} finding(s))`);
      const SEVMAP = { ERROR: ['high', 'FAIL'], WARNING: ['medium', 'WARN'], INFO: ['low', 'INFO'] };
      for (const f of j.results.slice(0, 100)) { const [sev, lvl] = SEVMAP[(f.extra && f.extra.severity) || 'WARNING'] || SEVMAP.WARNING; add(`X.semgrep`, sev, 'medium', lvl, `semgrep ${String(f.check_id).split('.').slice(-1)[0]}: ${String((f.extra && f.extra.message) || '').split('\n')[0].slice(0, 140)}`, relIn(f.path), f.start && f.start.line, f.check_id, 'Confirm in the code, then fix or suppress with a reason.'); }
    }
  } else notRun.push('semgrep (not installed)');
  // osv-scanner: known vulnerabilities from lockfiles (v2 "scan source", v1 fallback)
  if (have('osv-scanner', ['--version'])) {
    let r = runSync('osv-scanner', ['scan', 'source', '--format', 'json', '-r', root], { cwd: root, timeout: 300_000, maxBuffer: 128 * 1024 * 1024 });
    if (!/^\s*\{/.test(r.stdout || '')) r = runSync('osv-scanner', ['--format', 'json', '-r', root], { cwd: root, timeout: 300_000, maxBuffer: 128 * 1024 * 1024 });
    let j = null; try { j = JSON.parse(r.stdout); } catch {}
    if (!j) notRun.push(`osv-scanner (no data: ${String(r.stderr || '').split('\n').find((l) => l.trim()) || 'offline?'})`.slice(0, 160));
    else {
      const vul = []; for (const res of j.results || []) for (const p of res.packages || []) for (const v of p.vulnerabilities || []) vul.push({ pkg: `${p.package && p.package.name}@${p.package && p.package.version}`, id: v.id, file: res.source && res.source.path });
      done.push(`osv-scanner (${vul.length} vulnerability record(s))`);
      if (vul.length) { const pkgs = [...new Set(vul.map((v) => v.pkg))]; add('X.osv', 'high', 'high', 'FAIL', `osv-scanner: ${vul.length} known vulnerabilities in ${pkgs.length} package(s): ${pkgs.slice(0, 5).join(', ')}`, relIn(vul[0].file || 'lockfile'), null, vul.slice(0, 6).map((v) => v.id).join(', '), 'Upgrade to fixed versions (osv-scanner fix / npm audit fix), then re-run.'); }
    }
  } else notRun.push('osv-scanner (not installed)');
}

const all = [...groups.values()].map((g) => ({ ...g, level: a.strict && g.level === 'WARN' && SEV[g.severity] >= 3 ? 'FAIL' : g.level })).sort((x, y) => order[x.level] - order[y.level] || SEV[y.severity] - SEV[x.severity]);
const n = (l) => all.filter((g) => g.level === l).length;
const state = n('FAIL') ? 'FAIL' : 'PASS';
const reportFile = path.join(ultronDir(root, 'reports'), 'preflight.json');
atomicWrite(reportFile, JSON.stringify({ kit: KIT_VERSION, at: new Date().toISOString(), state, note: 'heuristic scan; not a security audit', files, findings: all.flatMap((g, gi) => g.locs.map((l, li) => ({ id: `${g.rule}#${gi + 1}.${li + 1}`, rule: g.rule, level: g.level, severity: g.severity, confidence: g.confidence, file: l.file, line: l.line, title: g.title, evidence: l.evidence, remediation: g.fix, verification: g.status }))), supply, suppressed: nSuppressed, suppressionNotes: supNotes, notRun, ran: done }, null, 1));
if (a.json) { console.log(fs.readFileSync(reportFile, 'utf8')); process.exit(state === 'FAIL' ? 1 : 0); }
const outL = [];
for (const g of all) {
  if (g.level === 'INFO' && !a.all) continue;
  const locs = g.locs.map((l) => `${l.file}${l.line ? ':' + l.line : ''}`);
  outL.push(`${g.level} ${g.rule} [${g.severity}/${g.confidence} confidence] ${g.title} x${g.locs.length}: ${locs.slice(0, 3).join(', ')}${locs.length > 3 ? ', ...' : ''}`);
  if (g.level === 'FAIL' || a.all) { const ev = g.locs.find((l) => l.evidence); if (ev) outL.push(`  evidence: ${ev.evidence}`); if (g.fix) outL.push(`  fix: ${g.fix}`); }
}
const shown = outL.length > 40 ? [...outL.slice(0, 40), `+${outL.length - 40} more lines (see ${relPath(process.cwd(), reportFile)})`] : outL;
if (shown.length) console.log(shown.join('\n'));
if (pkg || isPython(root)) console.log(`supply chain: lockfile ${supply.lockfile || (pkg && depNames.length ? 'MISSING' : 'n/a')} · deps checked ${supply.deps.checked}${supply.deps.missing.length ? `, ${supply.deps.missing.length} MISSING` : ''}${supply.deps.ask.length ? `, ${supply.deps.ask.length} suspicious` : ''}${supply.deps.notVerified.length ? `, ${supply.deps.notVerified.length} NOT verified` : ''} · install scripts ${supply.installScripts.length}${oddScripts.length ? ` (${oddScripts.length} unusual)` : ''} · audit ${supply.audit ? supply.audit.tool : 'NOT_RUN'}`);
for (const s of supNotes) console.log('WARN suppression: ' + s);
for (const s of SUP.filter((x) => !x.used)) console.log(`INFO suppression for ${s.rule}${s.path ? ' ' + s.path : ''} matched nothing (remove it?)`);
if (notRun.length) console.log(`not run: ${notRun.join('; ')}`);
console.log(`preflight: ${state} ${n('FAIL')} fail, ${n('WARN')} warn, ${n('INFO')} info · ${files} files${nSuppressed ? ` · ${nSuppressed} suppressed` : ''} · heuristic scan, not a security audit · ${relPath(process.cwd(), reportFile)}`);
process.exit(state === 'FAIL' ? 1 : 0);
