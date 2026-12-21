// Secret detection, redaction and sensitive-path classification. Shared by hooks, logs and reports.
// Redaction only changes what is displayed or stored; detection always runs on the raw text first,
// so redaction can never turn a security failure into a PASS.
import fs from 'node:fs';
import path from 'node:path';

// [type, regex]. Patterns are specific on purpose: a generic "long random string" rule drowns real findings.
export const SECRET_PATTERNS = [
  ['private-key', /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END[^-]*-----|$)/g],
  ['aws-access-key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g],
  ['github-token', /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/g],
  ['gitlab-token', /\bglpat-[A-Za-z0-9_-]{20,}\b/g],
  ['slack-token', /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g],
  ['stripe-key', /\b(?:sk|rk)_(?:live|test)_[0-9a-zA-Z]{16,}\b/g],
  ['anthropic-key', /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g],
  ['openai-key', /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{32,}\b/g],
  ['google-api-key', /\bAIza[0-9A-Za-z_-]{35}\b/g],
  ['telegram-bot-token', /\b\d{8,10}:AA[A-Za-z0-9_-]{33}\b/g],
  ['jwt', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g],
  ['url-credentials', /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:[^\s/@]{3,}@[^\s/]+/gi],
  ['npm-token', /\bnpm_[A-Za-z0-9]{36}\b/g],
  ['sendgrid-key', /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\b/g],
];
// KEY=value lines whose name says secret. Used for env-style output (printenv, .env dumps) only.
const ENV_SECRET_LINE = /^(\s*(?:export\s+)?[A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE|API_?KEY|ACCESS_?KEY|CREDENTIALS?|DATABASE_URL|DSN)[A-Z0-9_]*\s*(?:=|:(?=\s*["']?[^\s"'#]*[0-9!@#$%^&*+/=_-]))\s*)(["']?)([^\s"'#]{6,})\2/gim;

// Inline key=value / key: value anywhere in a line (logs, errors). The value must mix in a digit or symbol,
// so type annotations ("password: string") and prose stay readable.
const INLINE_SECRET = /\b((?:[A-Za-z0-9]+[_-])*(?:password|passwd|pwd|secret|client_secret|api[_-]?key|access[_-]?key|auth[_-]?token|token)\s*[=:]\s*)(["']?)((?=[^\s"',;]*[0-9!@#$%^&*+/=_-])[^\s"',;]{6,})\2/gi;
export function findSecrets(text) {
  const out = []; const s = String(text || '');
  for (const [type, re] of SECRET_PATTERNS) for (const m of s.matchAll(re)) out.push({ type, index: m.index, length: m[0].length });
  for (const m of s.matchAll(ENV_SECRET_LINE)) {
    const idx = m.index + m[1].length + m[2].length;
    if (!out.some((o) => idx >= o.index && idx < o.index + o.length) && !/^\[REDACTED/.test(m[3])) out.push({ type: 'env-secret', index: idx, length: m[3].length });
  }
  for (const m of s.matchAll(INLINE_SECRET)) {
    const idx = m.index + m[1].length + m[2].length;
    if (!out.some((o) => idx >= o.index && idx < o.index + o.length) && !/^\[REDACTED/.test(m[3]) && !/^(process\.env|os\.environ|\$\{|\$[A-Z_])/.test(m[3])) out.push({ type: 'inline-secret', index: idx, length: m[3].length });
  }
  return out.sort((a, b) => a.index - b.index);
}
const mask = (type, v) => `[REDACTED:${type}:${v.length}ch${v.length > 12 ? ':' + v.slice(0, 4) + '…' : ''}]`;
// Returns { text, count, types }. Keeps a short prefix and the length so failures stay debuggable.
export function redact(text) {
  const s = String(text ?? '');
  const hits = findSecrets(s);
  if (!hits.length) return { text: s, count: 0, types: [] };
  let out = '', last = 0;
  for (const h of hits) {
    if (h.index < last) continue;
    out += s.slice(last, h.index) + mask(h.type, s.slice(h.index, h.index + h.length));
    last = h.index + h.length;
  }
  return { text: out + s.slice(last), count: hits.length, types: [...new Set(hits.map((h) => h.type))] };
}
export const redactText = (t) => redact(t).text;

// ---------- sensitive paths ----------
const SENSITIVE_BASENAME = [
  /^\.env(\..+)?$/i,                                   // .env, .env.local, .env.production ...
  /^\.envrc$/i, /^\.netrc$/i, /^_netrc$/i, /^\.pgpass$/i, /^\.git-credentials$/i, /^\.pypirc$/i,
  /^id_(rsa|dsa|ecdsa|ed25519)(\.old)?$/i, /\.(pem|key|p12|pfx|jks|keystore|ppk|asc|gpg)$/i,
  /^(credentials|secrets?)(\.(json|ya?ml|toml|ini|txt))?$/i, /^service[-_]?account.*\.json$/i, /^.*-credentials\.json$/i,
  /^kubeconfig$/i, /^terraform\.tfvars(\.json)?$/i, /^.*\.tfstate(\.backup)?$/i, /^htpasswd$|^\.htpasswd$/i,
];
const SENSITIVE_DIRPART = [/(^|\/)\.aws\/(credentials|config)$/i, /(^|\/)\.ssh\/[^/]+$/i, /(^|\/)\.kube\/config$/i, /(^|\/)\.docker\/config\.json$/i, /(^|\/)\.config\/gcloud\//i, /(^|\/)\.azure\//i, /(^|\/)\.gnupg\//i];
const SAFE_BASENAME = /^\.env\.(example|sample|template|dist|defaults|schema)$|\.pub$|^.*\.example$/i;
const npmrcHasToken = (abs) => { try { return /_authToken|_auth\s*=|:_password/.test(fs.readFileSync(abs, 'utf8')); } catch { return false; } };

// p may be absolute, relative, Windows-style, or a symlink. root resolves relative paths.
export function sensitivePath(p, root = process.cwd()) {
  if (!p) return null;
  const raw = String(p).replace(/^["']|["']$/g, '');
  const norm = raw.replace(/\\/g, '/');
  const candidates = new Set([norm]);
  const isAbs = /^([A-Za-z]:\/|\/|~\/)/.test(norm);
  const abs = isAbs ? (norm.startsWith('~/') ? path.join(process.env.HOME || process.env.USERPROFILE || '', norm.slice(2)) : norm) : path.resolve(root, norm);
  candidates.add(abs.replace(/\\/g, '/'));
  try { candidates.add(fs.realpathSync(abs).replace(/\\/g, '/')); } catch {} // symlink -> real target
  for (const c of candidates) {
    const base = c.split('/').pop();
    if (SAFE_BASENAME.test(base)) continue;
    if (SENSITIVE_BASENAME.some((re) => re.test(base))) return `${base} looks like a secrets file`;
    if (SENSITIVE_DIRPART.some((re) => re.test(c))) return `${base} is a credentials file`;
    if (/^\.npmrc$|^\.yarnrc(\.yml)?$/i.test(base) && npmrcHasToken(abs)) return `${base} contains a registry token`;
  }
  return null;
}
// Words in a command or inline script that name a sensitive file (for "node -e" / "python -c" / cp / tar ...).
export function sensitiveNamesIn(text, root) {
  const found = [];
  for (const m of String(text).matchAll(/[\w.~/\\:-]*(?:\.env(?:\.[\w-]+)?|id_(?:rsa|dsa|ecdsa|ed25519)|\.pem|\.key|credentials(?:\.json)?|\.netrc|\.git-credentials|\.pgpass|\.npmrc)\b/gi)) {
    const w = m[0]; const why = sensitivePath(w, root);
    if (why) found.push({ word: w, why });
  }
  return found;
}
