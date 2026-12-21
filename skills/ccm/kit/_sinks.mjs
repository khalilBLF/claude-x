// Edit-time warnings: dangerous sinks and silent failures in lines Claude just added to source code.
// Advisory only (the PostToolUse hook adds them as context, it never blocks): preflight.mjs remains the full scan.
// Each rule: [id, files it applies to, regex over the ADDED text, short message]. An inline "ultron-ignore <id>: reason"
// in the added text silences that rule for the edit.
const JS = /\.(m?[jt]sx?|cjs|vue|svelte|astro)$/i;
const PY = /\.py$/i;
const CODE = /\.(m?[jt]sx?|cjs|vue|svelte|astro|py|go|rs|java|kt|cs|php|rb|c|cc|cpp|h|hpp|ino|swift|dart|ex|exs)$/i;
const C = /\.(c|cc|cpp|h|hpp|ino)$/i;
export const SINK_RULES = [
  ['silent-catch', CODE, /catch\s*(\(\s*\w*\s*\))?\s*\{\s*\}|\.catch\(\s*\(\s*\w*\s*\)\s*=>\s*(\{\s*\}|null|undefined)\s*\)|except(\s+\w+(\s+as\s+\w+)?)?\s*:\s*(\n\s*)?pass\b|except\s+Exception(\s+as\s+\w+)?\s*:\s*(\n\s*)?return\s+None\b|_\s*=\s*err\b|if\s+err\s*!=\s*nil\s*\{\s*\}/, 'an error is swallowed silently (empty catch / except: pass / ignored err): log it with context, return a typed error, or let it propagate'],
  ['xss-sink', JS, /\.(innerHTML|outerHTML)\s*[+]?=|dangerouslySetInnerHTML|document\.write\(|insertAdjacentHTML\(|v-html=|\{@html\s/, 'raw HTML sink: render text, or sanitize with a maintained sanitizer (DOMPurify) and say why it is safe'],
  ['code-eval', CODE, /(^|[^\w.])eval\s*\(|new\s+Function\s*\(|\bexec\s*\(\s*(f["']|["'][^"']*["']\s*\+|`[^`]*\$\{)/, 'dynamic code execution: use a parser or a lookup table instead of eval/new Function/exec'],
  ['shell-inject', CODE, /shell\s*=\s*True|child_process[\s\S]{0,80}\bexec(Sync)?\s*\(\s*`[^`]*\$\{|\bexec(Sync)?\s*\(\s*`[^`]*\$\{|os\.system\s*\(\s*(f["']|[^)]*\+)|Runtime\.getRuntime\(\)\.exec\(\s*[^)]*\+|subprocess\.\w+\(\s*f["']/, 'command built from a string: pass an argument array (execFile/spawn, subprocess.run([...]) without shell=True)'],
  ['sql-concat', CODE, /\b(SELECT\b[^"'`\n]*\bFROM|INSERT\s+INTO|UPDATE\s+[\w."\[\]]+\s+SET|DELETE\s+FROM)\b[^"'`\n]*["'`]\s*\+\s*[\w(]|f["'][^"'\n]*\b(SELECT\b[^"'`\n]*\bFROM|INSERT\s+INTO|UPDATE\s+[\w."\[\]]+\s+SET|DELETE\s+FROM)\b[^"'\n]*\{|`[^`]*\b(SELECT\b[^"'`\n]*\bFROM|INSERT\s+INTO|UPDATE\s+[\w."\[\]]+\s+SET|DELETE\s+FROM)\b[^`]*\$\{|\.(raw|execute|query)\(\s*["'][^"']*["']\s*%\s/i, 'SQL built by string concatenation: use parameters/placeholders or the query builder'],
  ['tls-off', CODE, /rejectUnauthorized\s*:\s*false|verify\s*=\s*False|InsecureSkipVerify\s*:\s*true|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0|CURLOPT_SSL_VERIFYPEER\s*,\s*(0|false)|setInsecure\(\)/, 'TLS verification disabled: fix the certificate chain or pin a CA instead (setInsecure is acceptable only on a lab device, say so)'],
  ['unsafe-deserialize', CODE, /pickle\.loads?\(|yaml\.load\((?![^)]*Loader\s*=\s*yaml\.(Safe|CSafe)Loader)|marshal\.loads\(|unserialize\(\s*\$_(GET|POST|REQUEST|COOKIE)|ObjectInputStream\(|BinaryFormatter|torch\.load\([^)]*weights_only\s*=\s*False/, 'unsafe deserialization of possibly untrusted data: use JSON or a safe loader'],
  ['weak-crypto', CODE, /createHash\(\s*['"](md5|sha1)['"]\s*\)\s*\.update\([^)]*(pass|pwd|secret|token)|hashlib\.(md5|sha1)\([^)]*(pass|pwd|secret)|Math\.random\(\)[^;\n]*\b(token|secret|password|otp|code|nonce|id)\b|\b\w*(token|secret|password|passwd|otp|nonce|salt|session_?id|api_?key)\w*\s*[:=]\s*[^;\n]{0,80}Math\.random\(\)|\brandom\.(random|randint|choice)\([^)]*\)[^\n]*(token|secret|password|otp)/i, 'weak crypto for a secret: hash passwords with argon2id/bcrypt, make tokens with crypto.randomBytes / secrets.token_urlsafe'],
  ['c-unsafe', C, /\bgets\s*\(|\bstrcpy\s*\(|\bstrcat\s*\(|\bsprintf\s*\(/, 'unbounded C string call: use fgets/strncpy-with-terminator/snprintf (or strlcpy) with the buffer size'],
  ['blocking-delay', /\.(ino|cpp|c)$/i, /\bdelay\s*\(\s*([5-9]\d{2}|\d{4,})\s*\)/, 'long blocking delay() in firmware: use a millis()-based state machine or an RTOS timer so the loop, Wi-Fi and the watchdog keep running'],
];

/** Warnings for the text added by one edit. Returns [{ id, msg }]. */
export function sinkWarnings(file, added) {
  const text = String(added || '');
  if (!text.trim() || !CODE.test(file) || /(^|\/)(test|tests|__tests__|spec|e2e|fixtures?)\/|\.(test|spec)\.|_test\.(go|py)$|(^|\/)test_[^/]+\.py$/.test(file)) return [];
  const out = [];
  for (const [id, applies, re, msg] of SINK_RULES) {
    if (!applies.test(file) || !re.test(text)) continue;
    if (new RegExp(`ultron-ignore\\s+(edit\\.)?${id}\\s*:\\s*\\S`).test(text)) continue;
    out.push({ id, msg });
  }
  return out;
}
