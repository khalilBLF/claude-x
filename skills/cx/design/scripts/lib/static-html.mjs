/**
 * Browser-free checks on raw HTML source, used by ud-check when Playwright/Chromium is missing.
 * Only checks that the markup alone decides; anything that needs layout, CSS cascade or script
 * output stays NOT_RUN. Regex-based by design (no dependencies): each check is scoped to keep
 * false positives near zero, and client-rendered apps (empty shells) produce few findings.
 */

const attr = (tag, name) => {
  const match = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return match ? (match[1] ?? match[2] ?? match[3] ?? '') : null;
};
const hasAttr = (tag, name) => new RegExp(`\\s${name}(?:\\s*=|[\\s>/])`, 'i').test(tag);
const textOf = html => html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ').replace(/\s+/g, ' ').trim();
const short = value => String(value).replace(/\s+/g, ' ').slice(0, 80);

/** Parse a viewport meta content string; returns { zoomDisabled, maxScale }. */
export function viewportZoom(content = '') {
  const pairs = Object.fromEntries(String(content).toLowerCase().split(/[,;]/).map(part => part.split('=').map(value => value.trim())).filter(pair => pair[0]));
  const maxScale = pairs['maximum-scale'] === undefined ? null : Number.parseFloat(pairs['maximum-scale']);
  const noScale = ['no', '0'].includes(pairs['user-scalable']);
  // SC 1.4.4 needs 200 % text zoom; a maximum-scale below 2 blocks it where the browser honours it.
  return { zoomDisabled: noScale || (maxScale !== null && Number.isFinite(maxScale) && maxScale < 2), maxScale };
}

/**
 * @param {string} source raw HTML
 * @param {RegExp} [slopTerms] generic-marketing-term pattern shared with the rendered audit
 * @returns {{FAIL:string[],WARN:string[],INFO:string[]}}
 */
export function auditHtmlSource(source = '', slopTerms) {
  const result = { FAIL: [], WARN: [], INFO: [] };
  const emit = (level, message) => { if (!result[level].includes(message)) result[level].push(message); };
  const html = String(source).replace(/<!--[\s\S]*?-->/g, '');
  const body = html.replace(/<(script|style|template|noscript)\b[\s\S]*?<\/\1\s*>/gi, ' ');

  const root = body.match(/<html\b[^>]*>/i)?.[0] ?? '';
  const lang = root ? attr(root, 'lang') : null;
  if (!lang || !lang.trim()) emit('FAIL', 'Missing document language: <html lang> (SC 3.1.1)');
  const dir = root ? (attr(root, 'dir') || '').toLowerCase() : '';
  if (/^(ar|he|fa|ur|ps|sd|ckb|yi|dv)(-|$)/i.test(lang || '') && dir !== 'rtl') emit('WARN', `Document language is ${lang} but <html dir="rtl"> is not set in the markup; verify direction is set before first paint`);
  if (!/<meta\b[^>]*\bcharset\s*=/i.test(body) && !/<meta\b[^>]*http-equiv\s*=\s*["']?content-type/i.test(body)) emit('FAIL', 'Missing character encoding declaration (<meta charset="utf-8">)');
  // Only the document title: <svg><title> elsewhere names a graphic, not the page.
  const head = body.split(/<body\b/i)[0].replace(/<svg\b[\s\S]*?<\/svg\s*>/gi, ' ');
  const title = head.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  if (!title || !textOf(title[1])) emit('FAIL', 'Missing or empty document title (SC 2.4.2)');
  const viewport = [...body.matchAll(/<meta\b[^>]*>/gi)].map(m => m[0]).find(tag => (attr(tag, 'name') || '').toLowerCase() === 'viewport');
  if (!viewport) emit('FAIL', 'Missing viewport meta tag');
  else if (viewportZoom(attr(viewport, 'content') || '').zoomDisabled) emit('FAIL', `Viewport meta blocks 200 % zoom (${short(attr(viewport, 'content'))}); remove user-scalable=no and any maximum-scale below 2 (SC 1.4.4)`);

  const headings = [...body.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi)];
  const h1 = headings.filter(m => m[1] === '1').length;
  if (headings.length && h1 !== 1) emit('WARN', `Found ${h1} <h1> elements in the markup; verify the intended heading structure`);
  let last = 0;
  for (const heading of headings) {
    const level = Number(heading[1]);
    if (last && level > last + 1) emit('WARN', `Heading level skips from h${last} to h${level}: "${short(textOf(heading[2]))}"`);
    last = level;
    if (!textOf(heading[2]) && !/\balt\s*=\s*["'][^"']+/i.test(heading[2]) && !hasAttr(heading[0], 'aria-label')) emit('FAIL', `Empty heading <h${level}> (SC 1.3.1 / 2.4.6)`);
  }

  for (const [tag] of body.matchAll(/<img\b[^>]*>/gi)) {
    const src = short(attr(tag, 'src') || attr(tag, 'srcset') || '(no src)').slice(0, 60);
    if (!hasAttr(tag, 'alt') && !/\brole\s*=\s*["']?(presentation|none)/i.test(tag) && attr(tag, 'aria-hidden') !== 'true') emit('FAIL', `Image has no alt attribute: ${src} (SC 1.1.1)`);
    if (attr(tag, 'width') === null || attr(tag, 'height') === null) emit('INFO', `Image without width and height attributes: ${src}; reserve space with them or CSS aspect-ratio (CLS)`);
  }
  for (const [tag] of body.matchAll(/<video\b[^>]*>/gi)) {
    if (hasAttr(tag, 'autoplay') && !hasAttr(tag, 'muted')) emit('WARN', 'Autoplay <video> without muted; sound that plays over 3 s needs a stop control (SC 1.4.2)');
  }

  for (const match of body.matchAll(/<button\b([^>]*)>([\s\S]{0,600}?)<\/button\s*>/gi)) {
    const [, attrs, inner] = match;
    const named = textOf(inner) || /\saria-label(ledby)?\s*=\s*["'][^"']+/i.test(attrs) || /\stitle\s*=\s*["'][^"']+/i.test(attrs)
      || /\b(alt|aria-label)\s*=\s*["'][^"']+/i.test(inner) || /<title\b[^>]*>[^<]+/i.test(inner);
    if (!named) emit('FAIL', `Button has no accessible name in the markup: <button${short(attrs)}> (SC 4.1.2)`);
  }
  for (const match of body.matchAll(/<a\b([^>]*\bhref\s*=[^>]*)>([\s\S]{0,600}?)<\/a\s*>/gi)) {
    const [, attrs, inner] = match;
    const named = textOf(inner) || /\saria-label(ledby)?\s*=\s*["'][^"']+/i.test(attrs) || /\stitle\s*=\s*["'][^"']+/i.test(attrs)
      || /\b(alt|aria-label)\s*=\s*["'][^"']+/i.test(inner) || /<title\b[^>]*>[^<]+/i.test(inner);
    if (!named) emit('FAIL', `Link has no accessible name in the markup: href=${short(attr(`<a ${attrs}>`, 'href') || '')} (SC 2.4.4 / 4.1.2)`);
  }

  const styles = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)].map(m => m[1]).join('\n')
    + [...body.matchAll(/\sstyle\s*=\s*"([^"]*)"/gi)].map(m => `x{${m[1]}}`).join('\n');
  if (/transition\s*:\s*all\b/i.test(styles)) emit('WARN', 'transition: all in authored CSS; enumerate the animated properties');
  if (/:focus\b(?!-visible|-within)[^{]*\{[^}]*outline\s*:\s*(none|0)\b/i.test(styles) && !/:focus-visible/i.test(styles)) emit('WARN', 'Focus outline removed with no :focus-visible replacement in the same CSS (SC 2.4.7)');

  if (slopTerms) {
    const found = textOf(body).match(new RegExp(slopTerms.source, 'gi'));
    if (found?.length) emit('WARN', `Potential generic marketing language: ${[...new Set(found.map(word => word.toLowerCase()))].join(', ')}`);
  }
  if (!/<(main|header|nav|footer)\b|role\s*=\s*["']main/i.test(body) && textOf(body).length > 200) emit('INFO', 'No <main>/<header>/<nav> landmark in the markup; verify landmarks after rendering');
  return result;
}
