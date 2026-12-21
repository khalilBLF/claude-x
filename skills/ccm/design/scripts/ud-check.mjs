#!/usr/bin/env node
/**
 * Ultimate Design browser heuristic audit.
 * Detects common implementation risks and captures screenshots. Not a WCAG conformance tool,
 * a usability study, or a visual-regression oracle. Without Playwright/Chromium it runs the
 * markup-only checks (lib/static-html.mjs), reports NOT_RUN for everything rendered, and exits 3.
 */
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { startStaticServer } from './lib/static-server.mjs';
import { detectGenericTells, SLOP_TERMS } from './lib/generic-tells.mjs';
import { auditHtmlSource } from './lib/static-html.mjs';
import { exitNotRun, isLoopbackHost, launchChromium, loadChromium } from './lib/browser.mjs';

const HELP = `
Ultimate Design browser audit

Usage:
  node ud-check.mjs <file.html | http(s)://url> [options]

Options:
  --out <dir>          Screenshot output directory (default: ./ud-shots)
  --widths <list>      CSS viewport widths (default: 1440,1024,768,390,320)
  --dark               Capture and inspect both light and dark color schemes
  --timeout <ms>       Navigation/selector timeout (default: 15000)
  --wait-for <selector> Wait for a selector after navigation
  --no-full            Skip full-page screenshots
  --report <file>      Write JSON report to this path
  --allow-remote       Permit an explicitly approved non-loopback http(s) URL
  --no-tells           Skip generic-UI tell prompts (purple gradients, glass, default face, centring, card rows)
  --help               Show this help

Needs Playwright and Chromium for rendered checks; set UD_CHROMIUM_PATH to use a system browser.
Without them, markup-only checks run and the result is NOT_RUN (exit 3).
Exit codes: 0 no FAIL, 1 FAIL found, 2 bad input, 3 NOT_RUN (browser stack missing).
`;

const argv = process.argv.slice(2);
const getOpt = (name, fallback) => {
  const index = argv.indexOf(`--${name}`);
  return index >= 0 && argv[index + 1] && !argv[index + 1].startsWith('--') ? argv[index + 1] : fallback;
};
const has = name => argv.includes(`--${name}`);
if (has('help') || argv.includes('-h')) { console.log(HELP); process.exit(0); }

const valueOptions = new Set(['out', 'widths', 'timeout', 'wait-for', 'report']);
const target = argv.find((value, index) => !value.startsWith('--') && !(index > 0 && valueOptions.has(argv[index - 1].slice(2))));
if (!target) { console.error(HELP); process.exit(2); }
let remoteTarget = null;
if (/^https?:\/\//i.test(target)) {
  try {
    remoteTarget = new URL(target);
    if (remoteTarget.username || remoteTarget.password) throw new Error('Credentials are not allowed in the target URL.');
    if (!isLoopbackHost(remoteTarget.hostname) && !has('allow-remote')) {
      throw new Error('Remote host blocked by default. Use a local development server or pass --allow-remote for an approved non-production test environment.');
    }
  } catch (error) {
    console.error(`UD-CHECK: INPUT — ${error.message}`);
    process.exit(2);
  }
}
const out = resolve(getOpt('out', 'ud-shots'));
const timeout = Math.min(120000, Math.max(3000, Number(getOpt('timeout', '15000')) || 15000));
const widths = [...new Set(getOpt('widths', '1440,1024,768,390,320')
  .split(',').map(value => Number(value.trim())).filter(value => Number.isInteger(value) && value >= 240 && value <= 3840))];
if (!widths.length) { console.error('UD-CHECK: INPUT — no valid viewport width (integers 240–3840).'); process.exit(2); }
const widest = Math.max(...widths);
const schemes = has('dark') ? ['light', 'dark'] : ['light'];
const heights = new Map([[1440, 900], [1280, 800], [1024, 768], [820, 1180], [768, 1024], [430, 932], [414, 896], [390, 844], [375, 812], [360, 780], [320, 640]]);
const heightFor = width => heights.get(width) ?? (width <= 430 ? 850 : 900);
const reportPath = getOpt('report', null);
const MAX_PRINTED = 40;

const report = {
  target: remoteTarget ? remoteTarget.toString() : resolve(target),
  checkedAt: new Date().toISOString(),
  widths,
  schemes,
  screenshots: [],
  FAIL: [], WARN: [], INFO: [],
  limitations: [
    'This is a heuristic browser audit, not WCAG certification.',
    'Contrast checks are skipped for text on gradients, images, filters, translucent ancestors and unsupported computed backgrounds.',
    'Automated checks do not replace keyboard, screen-reader, usability, content, or visual-design review.',
    'Responsive layout and some focus/target-size findings require human judgment.',
  ],
};

async function writeReport(summary) {
  if (!reportPath) return;
  await mkdir(dirname(resolve(reportPath)), { recursive: true });
  await writeFile(resolve(reportPath), `${JSON.stringify({ ...report, summary }, null, 2)}\n`, 'utf8');
  console.log(`JSON report: ${resolve(reportPath)}`);
}

/** No browser: run markup-only checks on the file or the served HTML, then exit 3 (NOT_RUN). */
async function notRun(why) {
  let source = null;
  try {
    if (remoteTarget) {
      const response = await fetch(remoteTarget, { redirect: 'manual', signal: AbortSignal.timeout(timeout) });
      if (response.ok && /html/i.test(response.headers.get('content-type') || '')) source = await response.text();
    } else source = await readFile(resolve(target), 'utf8');
  } catch { /* the static pass is best effort */ }
  const lines = [];
  if (source !== null) {
    const found = auditHtmlSource(source, SLOP_TERMS);
    report.staticChecks = found;
    lines.push('\nULTIMATE DESIGN — MARKUP-ONLY CHECKS (no browser)');
    for (const level of ['FAIL', 'WARN', 'INFO']) {
      if (!found[level].length) continue;
      lines.push(`\n${level} (${found[level].length})`);
      for (const message of found[level].slice(0, MAX_PRINTED)) lines.push(`  - ${message}`);
    }
    lines.push(`\nMarkup checks: ${found.FAIL.length} fail, ${found.WARN.length} warn, ${found.INFO.length} info. Rendered checks (contrast, overflow, targets, focus, motion, tells, screenshots) did NOT run.`);
  } else lines.push('Markup could not be read; no check ran.');
  const summary = { fail: 0, warn: 0, info: 0, status: 'NOT_RUN', reason: why, static: report.staticChecks ? { fail: report.staticChecks.FAIL.length, warn: report.staticChecks.WARN.length, info: report.staticChecks.INFO.length } : null };
  for (const line of lines) console.log(line);
  await writeReport(summary);
  exitNotRun('UD-CHECK', why);
}

if (!remoteTarget) {
  try { if (!(await stat(resolve(target))).isFile()) throw new Error(`not a file: ${resolve(target)}`); }
  catch (error) { console.error(`UD-CHECK: INPUT — ${error.code === 'ENOENT' ? `file not found: ${resolve(target)}` : error.message}`); process.exit(2); }
}
const loaded = loadChromium();
if (!loaded.chromium) await notRun(loaded.why);

let url;
let localServer;
try {
  if (remoteTarget) url = remoteTarget.toString();
  else { localServer = await startStaticServer(target); url = localServer.url; }
} catch (error) {
  console.error(`UD-CHECK: INPUT — ${error.message}`);
  process.exit(2);
}
report.target = url;

// Findings are merged across viewports: message -> ["1440px, light", ...] in first-seen order.
const findings = { FAIL: new Map(), WARN: new Map(), INFO: new Map() };
function add(level, message, where = null) {
  const list = findings[level].get(message) ?? [];
  if (where && !list.includes(where)) list.push(where);
  findings[level].set(message, list);
}

const auditPage = async (page, width) => page.evaluate(({ width, slopSource }) => {
  const result = { FAIL: [], WARN: [], INFO: [] };
  const emit = (level, message) => { if (!result[level].includes(message)) result[level].push(message); };
  const describe = element => {
    if (!element) return '(missing element)';
    const id = element.id ? `#${element.id}` : '';
    const classes = [...element.classList].slice(0, 2).map(value => `.${value}`).join('');
    const label = (element.innerText || element.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 42);
    return `${element.tagName.toLowerCase()}${id}${classes}${label ? ` “${label}”` : ''}`;
  };
  const visible = element => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) > 0.01 && rect.width > 0 && rect.height > 0;
  };
  const canvas = document.createElement('canvas');
  canvas.width = 1; canvas.height = 1;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  // A colour the canvas cannot parse leaves fillStyle unchanged: detect that instead of reading black.
  const parseColor = value => {
    if (!context || !value) return null;
    if (value === 'transparent') return [0, 0, 0, 0];
    context.fillStyle = '#010203';
    context.fillStyle = value;
    if (context.fillStyle === '#010203' && !/^#010203$|^rgb\(\s*1,\s*2,\s*3\s*\)$/i.test(value.trim())) return null;
    context.clearRect(0, 0, 1, 1);
    context.fillRect(0, 0, 1, 1);
    const rgba = context.getImageData(0, 0, 1, 1).data;
    return [rgba[0], rgba[1], rgba[2], rgba[3] / 255];
  };
  const blend = (foreground, background) => {
    const alpha = foreground[3];
    return [0, 1, 2].map(index => foreground[index] * alpha + background[index] * (1 - alpha));
  };
  const luminance = rgb => {
    const linear = value => { value /= 255; return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2]);
  };
  const contrast = (first, second) => {
    const values = [luminance(first), luminance(second)].sort((a, b) => b - a);
    return (values[0] + 0.05) / (values[1] + 0.05);
  };
  // Background from DOM ancestors only; null when anything non-deterministic is in the chain.
  const solidBackground = element => {
    const layers = [];
    for (let current = element; current; current = current.parentElement) {
      const style = getComputedStyle(current);
      if (style.backgroundImage !== 'none' || (style.filter !== 'none' && style.filter !== '') || (style.backdropFilter && style.backdropFilter !== 'none')) return null;
      if (Number(style.opacity) < 0.99 || (style.mixBlendMode && style.mixBlendMode !== 'normal')) return null;
      const color = parseColor(style.backgroundColor);
      if (!color) return null;
      if (color[3] > 0) layers.push(color);
      if (color[3] >= 1) break;
    }
    let background = [255, 255, 255];
    for (const layer of layers.reverse()) background = blend(layer, background);
    return background;
  };
  // True when something that is not a DOM ancestor is painted behind or over the text (hero text over an
  // absolutely positioned <img>, a scrim, an overlay): ancestor colours would then give a false ratio.
  const overlaid = element => {
    const box = element.getBoundingClientRect();
    const x = box.left + box.width / 2;
    const y = box.top + Math.min(box.height / 2, 12);
    if (x >= 0 && y >= 0 && x < innerWidth && y < innerHeight) {
      for (const hit of document.elementsFromPoint(x, y)) {
        if (hit === element || element.contains(hit) || hit.contains(element)) continue;
        const style = getComputedStyle(hit);
        if (hit.matches('img,video,canvas,svg,picture,iframe,object,embed') || style.backgroundImage !== 'none' || (parseColor(style.backgroundColor)?.[3] ?? 0) > 0) return true;
      }
      return false;
    }
    for (let node = element; node && node !== document.body; node = node.parentElement) {
      if (['absolute', 'fixed'].includes(getComputedStyle(node).position)) return true; // outside the viewport: be conservative
    }
    return false;
  };
  const directText = element => [...element.childNodes].some(node => node.nodeType === Node.TEXT_NODE && node.textContent.trim().length > 0);
  const accessibleName = element => {
    const labelledBy = element.getAttribute('aria-labelledby');
    if (labelledBy && labelledBy.split(/\s+/).some(id => document.getElementById(id)?.textContent.trim())) return true;
    if (element.getAttribute('aria-label')?.trim()) return true;
    if (element.labels?.length) return true;
    if ((element.innerText || element.textContent || '').trim()) return true;
    if (element.getAttribute('title')?.trim()) return true;
    if (element.querySelector('img[alt]:not([alt=""]), [aria-label]:not([aria-label=""]), svg title')) return true;
    return false;
  };

  // Viewport-level overflow. Intentional inner scrollers may still exist and are not page overflow.
  const doc = document.documentElement;
  const rtl = getComputedStyle(doc).direction === 'rtl';
  if (doc.scrollWidth > doc.clientWidth + 1) {
    const suspects = [...document.querySelectorAll('body *')].filter(element => {
      if (!visible(element) || element.closest('[data-ud-check="ignore-overflow"]')) return false;
      const box = element.getBoundingClientRect();
      for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
        const style = getComputedStyle(parent);
        if (/(auto|scroll|hidden|clip)/.test(style.overflowX) && parent.scrollWidth > parent.clientWidth + 1) return false;
      }
      return box.right > doc.clientWidth + 1 || box.left < -1;
    }).slice(0, 5).map(describe);
    emit('FAIL', `Page-level horizontal overflow (document ${doc.scrollWidth}px wide in a ${doc.clientWidth}px viewport; SC 1.4.10 at 320px). Likely elements: ${suspects.join('; ') || 'inspect document width and fixed-position elements'}`);
  }

  // Text contrast, SC 1.4.3. Ratios are not rounded (4.499:1 fails). Deterministic solid backgrounds only.
  const arabic = /\p{Script=Arabic}/u;
  for (const element of document.querySelectorAll('body *')) {
    if (!visible(element) || !directText(element) || element.closest('[data-ud-check="ignore-contrast"]')) continue;
    const box = element.getBoundingClientRect();
    if (box.width <= 1 || box.height <= 1) continue; // visually hidden text has no contrast requirement
    const style = getComputedStyle(element);
    const text = element.textContent.trim();
    if (rtl || arabic.test(text)) {
      const spacing = Number.parseFloat(style.letterSpacing);
      if (arabic.test(text) && Number.isFinite(spacing) && Math.abs(spacing) > 0.01) emit('WARN', `letter-spacing ${style.letterSpacing} on Arabic text breaks joining: ${describe(element)}; set letter-spacing: 0 under :lang(ar)`);
    }
    // Inactive components are exempt (SC 1.4.3 "incidental").
    if (element.closest(':disabled, [aria-disabled="true"], [inert]')) continue;
    const foreground = parseColor(style.color);
    const background = solidBackground(element);
    if (!foreground || !background || overlaid(element)) continue;
    const effectiveForeground = blend(foreground, background);
    const fontSize = Number.parseFloat(style.fontSize) || 16;
    const fontWeight = Number.parseInt(style.fontWeight, 10) || 400;
    // Large = 18pt (24px) or 14pt bold (≈18.5px per the Understanding document).
    const isLarge = fontSize >= 24 || (fontSize >= 18.5 && fontWeight >= 700);
    const required = isLarge ? 3 : 4.5;
    const ratio = contrast(effectiveForeground, background);
    if (ratio < required) {
      emit('FAIL', `Text contrast ${(Math.floor(ratio * 100) / 100).toFixed(2)}:1 < ${required}:1 (${fontSize.toFixed(1)}px/${fontWeight}) on ${describe(element)}`);
    }
    if (fontSize < 12 && text.length > 2) {
      emit('WARN', `Very small text (${fontSize.toFixed(1)}px) on ${describe(element)}; verify legibility and purpose`);
    }
  }

  // Target size, SC 2.5.8: 24×24 CSS px unless the spacing, inline or user-agent exception holds.
  const selector = 'a[href],button,input:not([type="hidden"]),select,textarea,summary,[role="button"],[role="link"],[role="checkbox"],[role="radio"],[role="switch"],[role="tab"],[role="menuitem"],[role="option"]';
  const targets = [...document.querySelectorAll(selector)]
    .filter(element => visible(element) && !element.closest('[data-ud-check="ignore-target"]') && !element.closest(':disabled, [inert]'))
    .map(element => ({ element, box: element.getBoundingClientRect() }));
  const small = targets.filter(({ box }) => box.width < 24 || box.height < 24);
  const center = box => [box.left + box.width / 2, box.top + box.height / 2];
  const circleHitsRect = ([cx, cy], box) => {
    const dx = Math.max(box.left - cx, 0, cx - box.right);
    const dy = Math.max(box.top - cy, 0, cy - box.bottom);
    return dx * dx + dy * dy < 144; // radius 12 px
  };
  for (const item of small) {
    const { element, box } = item;
    const style = getComputedStyle(element);
    const parentText = [...(element.parentElement?.childNodes ?? [])].some(node => node !== element && node.nodeType === Node.TEXT_NODE && node.textContent.trim());
    if (style.display === 'inline' && parentText) continue; // inline exception: target inside a sentence
    const nativeToggle = element.matches('input[type="checkbox"],input[type="radio"]') && style.appearance !== 'none';
    const label = element.labels?.[0]?.getBoundingClientRect();
    const labelBig = label && label.width >= 24 && label.height >= 24;
    const c = center(box);
    const conflict = targets.find(other => other !== item && !other.element.contains(element) && !element.contains(other.element)
      && (circleHitsRect(c, other.box) || (small.includes(other) && Math.hypot(...center(other.box).map((v, i) => v - c[i])) < 24)));
    const size = `${Math.round(box.width)}×${Math.round(box.height)}`;
    if (!conflict) emit('INFO', `Target ${size} below 24px passes the spacing exception (no other target within its 24px circle): ${describe(element)}`);
    else if (nativeToggle || labelBig) emit('INFO', `Target ${size} near ${describe(conflict.element)}: ${nativeToggle ? 'unstyled native control (user-agent exception may apply)' : 'its label is a ≥24px click target'}; confirm: ${describe(element)}`);
    else emit('WARN', `Target ${size} below 24×24 with ${describe(conflict.element)} inside its 24px spacing circle (SC 2.5.8): ${describe(element)}`);
  }
  if (width <= 600) {
    for (const { element, box } of targets) {
      const min = Math.min(box.width, box.height);
      if (min >= 24 && min < 40 && element.matches('button,[role="button"],input[type="submit"],input[type="button"]')) emit('INFO', `Compact touch target ${Math.round(box.width)}×${Math.round(box.height)}: ${describe(element)}; primary touch actions read best at 44–48px`);
    }
  }

  // Document basics.
  if (!document.querySelector('meta[charset]') && document.characterSet !== 'UTF-8') emit('FAIL', 'Missing character encoding declaration');
  const html = document.documentElement;
  if (!html.lang) emit('FAIL', 'Missing document language: <html lang> (SC 3.1.1)');
  if (/^(ar|he|fa|ur|ps|sd|ckb|yi|dv)(-|$)/i.test(html.lang || '') && !rtl) emit('WARN', `Document language is ${html.lang}, but the root direction is not rtl; set <html dir="rtl">`);
  if (!document.title.trim()) emit('FAIL', 'Missing document title (SC 2.4.2)');
  const viewportMeta = document.querySelector('meta[name="viewport"]');
  if (!viewportMeta) emit('FAIL', 'Missing viewport meta tag');
  else {
    const pairs = Object.fromEntries((viewportMeta.content || '').toLowerCase().split(/[,;]/).map(part => part.split('=').map(value => value.trim())).filter(pair => pair[0]));
    const maxScale = pairs['maximum-scale'] === undefined ? Infinity : Number.parseFloat(pairs['maximum-scale']);
    if (['no', '0'].includes(pairs['user-scalable']) || maxScale < 2) emit('FAIL', `Viewport meta blocks 200 % zoom (${viewportMeta.content}); remove user-scalable=no and any maximum-scale below 2 (SC 1.4.4)`);
  }
  if (!document.querySelector('meta[name="description"]')) emit('INFO', 'No meta description found (may be intentional for an app route)');
  const h1Count = [...document.querySelectorAll('h1')].filter(visible).length;
  if (h1Count !== 1) emit('WARN', `Found ${h1Count} visible h1 elements; verify the page's intended heading structure`);
  let lastHeading = 0;
  for (const heading of document.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
    const level = Number(heading.tagName.slice(1));
    if (lastHeading && level > lastHeading + 1) emit('WARN', `Heading level skips from h${lastHeading} to h${level}: ${describe(heading)}`);
    lastHeading = level;
  }
  if (!document.querySelector('main, [role="main"]')) emit('INFO', 'No <main> landmark; screen-reader users lose the "skip to content" target');

  // Media.
  const src = image => (image.currentSrc || image.src || '(no src)').slice(0, 120);
  for (const image of document.images) {
    const decorative = image.matches('[role="presentation"], [role="none"], [aria-hidden="true"]');
    if (!image.hasAttribute('alt') && !decorative) emit('FAIL', `Image has no alt attribute: ${src(image)} (SC 1.1.1)`);
    if ((!image.hasAttribute('width') || !image.hasAttribute('height')) && getComputedStyle(image).aspectRatio === 'auto') {
      emit('WARN', `Image has no width+height attributes or CSS aspect-ratio (layout shift): ${src(image)}`);
    }
    if (image.complete && image.naturalWidth === 0 && (image.currentSrc || image.src)) emit('FAIL', `Image failed to load: ${src(image)}`);
  }
  for (const video of document.querySelectorAll('video[autoplay]')) {
    if (!video.muted) emit('WARN', `Autoplay video is not muted (SC 1.4.2): ${describe(video)}`);
    if (!video.controls) emit('INFO', `Autoplay video without native controls; motion over 5 s needs pause/stop (SC 2.2.2): ${describe(video)}`);
  }

  // Accessible names and form labels.
  for (const control of document.querySelectorAll('button,a[href],[role="button"],[role="link"]')) {
    if (!visible(control) && !control.matches(':focus-visible')) continue;
    if (!accessibleName(control)) emit('FAIL', `Interactive control has no detectable accessible name (SC 4.1.2): ${describe(control)}`);
    if (control.matches('[role="button"],[role="link"]') && !control.matches('a[href],button,input,summary') && !control.hasAttribute('tabindex')) {
      emit('WARN', `Custom role="${control.getAttribute('role')}" is not focusable (no tabindex): ${describe(control)}; use a native element`);
    }
  }
  for (const field of document.querySelectorAll('input,select,textarea')) {
    if (['hidden', 'submit', 'reset', 'button', 'image'].includes(field.type) || field.disabled) continue;
    if (!field.labels?.length && !field.getAttribute('aria-label')?.trim() && !field.getAttribute('aria-labelledby') && !field.getAttribute('title')?.trim()) {
      emit('FAIL', `Form field has no label${field.placeholder ? ' (a placeholder is not a label)' : ''} (SC 1.3.1 / 4.1.2): ${describe(field)}`);
    }
  }
  for (const link of document.querySelectorAll('a[target="_blank"]')) {
    if (!/new (tab|window)|external|opens/i.test(`${link.textContent} ${link.getAttribute('aria-label') || ''} ${link.title}`)) {
      emit('INFO', `Link opens a new window without saying so: ${describe(link)}; announce it in the text or the icon's name`);
    }
  }

  // Motion, focus and direction heuristics from same-origin stylesheets.
  let focusStyleFound = false;
  let physical = 0;
  const physicalSamples = new Set();
  for (const sheet of document.styleSheets) {
    let rules;
    try { rules = sheet.cssRules; } catch { continue; }
    const walk = list => {
      for (const rule of list) {
        if (rule.cssRules) walk(rule.cssRules);
        const selectorText = rule.selectorText || '';
        const cssText = rule.cssText || '';
        if (selectorText.includes(':focus-visible')) focusStyleFound = true;
        if (rule.style?.transitionProperty?.split(',').some(value => value.trim() === 'all') && rule.style.transitionDuration && !/^0s(,\s*0s)*$/.test(rule.style.transitionDuration)) {
          emit('WARN', `transition: all in ${selectorText || '(unknown selector)'}; enumerate animated properties`);
        }
        if (/:focus(?![-\w])/.test(selectorText) && /outline(-style|-width)?\s*:\s*(none|0(px)?)(?![\w.])/i.test(cssText) && !selectorText.includes(':focus-visible')) {
          emit('WARN', `Outline removed in focus rule ${selectorText}; verify an equally visible replacement (SC 2.4.7)`);
        }
        if (rtl && rule.style) {
          for (const property of ['margin-left', 'margin-right', 'padding-left', 'padding-right', 'left', 'right', 'border-left', 'border-right', 'border-left-width', 'border-right-width']) {
            // Literal longhands only: a symmetric shorthand (padding: 1rem) also fills padding-left but is direction-safe.
            if (new RegExp(`(^|[;{\\s])${property}\\s*:`).test(rule.style.cssText) && !/^(0|0px|auto|initial|unset)$/.test(rule.style.getPropertyValue(property).trim())) { physical += 1; if (physicalSamples.size < 3) physicalSamples.add(`${selectorText} { ${property} }`); }
          }
          if (/^(left|right)$/.test(rule.style.getPropertyValue('text-align').trim())) { physical += 1; if (physicalSamples.size < 3) physicalSamples.add(`${selectorText} { text-align }`); }
        }
      }
    };
    walk(rules);
  }
  if (!focusStyleFound) emit('INFO', 'No authored :focus-visible selector detected; browser defaults may still be visible — keyboard-check the rendered focus ring');
  if (physical) emit('INFO', `${physical} physical left/right declarations in an RTL document (e.g. ${[...physicalSamples].join('; ')}); use logical properties unless the value is direction-independent`);

  // Heuristic copy/style warnings. These are deliberately never hard failures.
  const bodyText = document.body?.innerText || '';
  const matches = bodyText.match(new RegExp(slopSource, 'gi'));
  if (matches?.length) emit('WARN', `Potential generic marketing language detected: ${[...new Set(matches.map(word => word.toLowerCase()))].join(', ')}. Review context; do not remove legitimate usage automatically`);
  const emojiAreas = [...document.querySelectorAll('h1,h2,h3,button,a,[role="button"]')]
    .filter(element => /\p{Extended_Pictographic}/u.test(element.textContent || '')).slice(0, 4);
  if (emojiAreas.length) emit('INFO', `Emoji found in heading/control text: ${emojiAreas.map(describe).join('; ')}. Confirm this is intentional rather than an icon-system substitute`);

  // Raw facts for the generic-UI tell classifier (scripts/lib/generic-tells.mjs). Collected, not judged, here.
  const viewportArea = innerWidth * innerHeight;
  const considered = [...document.querySelectorAll('body *')]
    .filter(element => !element.closest('[data-ud-check="ignore-tells"]') && visible(element)).slice(0, 4000);
  const facts = { gradients: [], textGradients: 0, blurPanels: 0, centered: { centered: 0, total: 0 }, cardGroups: [], radii: [], emojiIcons: emojiAreas.length };
  const signatures = new Map();
  for (const element of considered) {
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    const area = box.width * box.height;
    const clipText = style.backgroundClip === 'text' || style.webkitBackgroundClip === 'text';
    if (/gradient\(/.test(style.backgroundImage)) {
      if (clipText) facts.textGradients += 1;
      if (clipText || area >= viewportArea * 0.04) facts.gradients.push(style.backgroundImage.slice(0, 600));
    }
    if (/blur\(/.test(style.backdropFilter || style.webkitBackdropFilter || '')) facts.blurPanels += 1;
    if (element.matches('p,h1,h2,h3,li,blockquote') && directText(element)) {
      facts.centered.total += 1;
      if (style.textAlign === 'center') facts.centered.centered += 1;
    }
    const filled = (parseColor(style.backgroundColor)?.[3] || 0) > 0 || style.boxShadow !== 'none' || Number.parseFloat(style.borderTopWidth) > 0;
    const radius = Number.parseFloat(style.borderTopLeftRadius) || 0;
    if (filled && area > 1200) facts.radii.push(radius);
    if (filled && radius >= 8 && element.parentElement) {
      const key = `${element.tagName}|${element.className}|${radius}|${style.boxShadow}|${Math.round(box.width)}|${Math.round(box.top)}`;
      const parentKey = signatures.get(element.parentElement) || new Map();
      parentKey.set(key, (parentKey.get(key) || 0) + 1);
      signatures.set(element.parentElement, parentKey);
    }
  }
  for (const counts of signatures.values()) for (const size of counts.values()) if (size >= 3) facts.cardGroups.push(size);
  facts.bodyFont = getComputedStyle(document.body).fontFamily;
  const display = document.querySelector('h1');
  facts.displayFont = display ? getComputedStyle(display).fontFamily : '';
  result.facts = facts;

  return result;
}, { width, slopSource: SLOP_TERMS.source });

// Walk the first Tab stops: each must be visible, show an indicator, and not be hidden under sticky/fixed UI (SC 2.4.7, 2.4.11).
async function keyboardPass(page) {
  const issues = [];
  let previous = null;
  for (let step = 0; step < 15; step += 1) {
    await page.keyboard.press('Tab').catch(() => {});
    const state = await page.evaluate(() => {
      const active = document.activeElement;
      if (!active || active === document.body || active === document.documentElement) return { none: true };
      const tag = `${active.tagName.toLowerCase()}${active.id ? `#${active.id}` : ''} “${(active.innerText || active.getAttribute('aria-label') || '').trim().slice(0, 30)}”`;
      const box = active.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) return { tag, issue: 'keyboard focus landed on a zero-size element' };
      const style = getComputedStyle(active);
      const ring = (style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) > 0) || style.boxShadow !== 'none';
      const points = [[0.5, 0.5], [0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9]].map(([x, y]) => [box.left + box.width * x, box.top + box.height * y]);
      const coveredBy = points.map(([x, y]) => {
        if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return null;
        const hit = document.elementFromPoint(x, y);
        if (!hit || hit === active || active.contains(hit) || hit.contains(active)) return null;
        for (let node = hit; node && node !== document.body; node = node.parentElement) {
          const position = getComputedStyle(node).position;
          if (position === 'fixed' || position === 'sticky') return node;
        }
        return null;
      });
      const obscured = coveredBy.every(Boolean) && coveredBy.every(node => node === coveredBy[0]);
      if (obscured) return { tag, issue: `focused control is entirely hidden under ${coveredBy[0].tagName.toLowerCase()}${coveredBy[0].id ? `#${coveredBy[0].id}` : ''} (SC 2.4.11); add scroll-padding-block for sticky bars` };
      if (active.matches(':focus-visible') && !ring) return { tag, issue: 'no outline or box-shadow on focus; verify another visible indicator (SC 2.4.7)' };
      return { tag };
    }).catch(() => ({ issue: 'keyboard focus state could not be inspected' }));
    if (state.none) { if (step === 0) issues.push('Tab did not move focus to any control'); break; }
    if (state.issue) issues.push(`${state.issue}: ${state.tag ?? ''}`);
    if (state.tag && state.tag === previous) break; // focus stopped moving (end of page or a trap; inspect manually)
    previous = state.tag;
  }
  return issues;
}

const launched = await launchChromium(loaded.chromium);
if (!launched.browser) { await localServer?.close().catch(() => {}); await notRun(launched.why); }
const browser = launched.browser;
try {
  for (const width of widths) {
    for (const scheme of schemes) {
      const where = `${width}px, ${scheme}`;
      const context = await browser.newContext({ viewport: { width, height: heightFor(width) }, colorScheme: scheme, reducedMotion: 'no-preference', deviceScaleFactor: 1 });
      const page = await context.newPage();
      const pageErrors = [];
      const consoleErrors = [];
      const failedRequests = [];
      page.on('pageerror', error => pageErrors.push(error.message));
      page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });
      page.on('requestfailed', request => failedRequests.push(`${request.url().slice(0, 160)} — ${request.failure()?.errorText ?? 'request failed'}`));

      let navigationSucceeded = false;
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout });
        navigationSucceeded = true;
      } catch (error) {
        add('FAIL', `Navigation failed: ${error.message.split('\n')[0].slice(0, 220)}`, where);
      }
      if (navigationSucceeded) {
        try { await page.waitForLoadState('networkidle', { timeout: Math.min(timeout, 5000) }); }
        catch { add('INFO', 'Network did not become idle within 5 s; inspection continued (persistent connections are normal)', where); }
        const waitFor = getOpt('wait-for', null);
        if (waitFor) {
          try { await page.locator(waitFor).first().waitFor({ state: 'visible', timeout }); }
          catch { add('FAIL', `Required selector did not become visible: ${waitFor}`, where); }
        }
        await page.evaluate(() => document.fonts?.ready ?? Promise.resolve()).catch(() => {});
        // Trigger lazy content, then return to the top for fold capture.
        await page.evaluate(async () => {
          const step = Math.max(300, Math.floor(innerHeight * 0.75));
          for (let y = 0; y < Math.min(document.documentElement.scrollHeight, 40000); y += step) {
            scrollTo(0, y);
            await new Promise(resolvePromise => setTimeout(resolvePromise, 70));
          }
          scrollTo(0, 0);
        }).catch(() => {});
        await page.waitForTimeout(350);

        await mkdir(out, { recursive: true });
        const prefix = `${width}${scheme === 'dark' ? '-dark' : ''}`;
        const foldPath = resolve(out, `${prefix}-fold.png`);
        await page.screenshot({ path: foldPath, fullPage: false })
          .then(() => report.screenshots.push(foldPath))
          .catch(error => add('WARN', `Fold screenshot failed: ${error.message.split('\n')[0]}`, where));
        if (!has('no-full')) {
          const fullPath = resolve(out, `${prefix}-full.png`);
          await page.screenshot({ path: fullPath, fullPage: true }).then(() => report.screenshots.push(fullPath))
            .catch(error => add('WARN', `Full-page screenshot failed (page may exceed capture limits): ${error.message.split('\n')[0]}`, where));
        }

        const pageFindings = await auditPage(page, width);
        for (const level of ['FAIL', 'WARN', 'INFO']) for (const finding of pageFindings[level]) add(level, finding, where);
        // Generic-UI tells are judged once per page (widest light run), as review prompts only.
        if (width === widest && scheme === 'light' && !has('no-tells')) {
          for (const tell of detectGenericTells(pageFindings.facts)) add('INFO', `Generic-UI tell (review, not a defect): ${tell}`, where);
        }
        for (const error of pageErrors) add('FAIL', `Uncaught page error: ${error.slice(0, 220)}`, where);
        for (const error of consoleErrors.slice(0, 10)) add('WARN', `Browser console error: ${error.slice(0, 220)}`, where);
        for (const failure of failedRequests.slice(0, 10)) add('WARN', `Failed network request: ${failure.slice(0, 220)}`, where);
        for (const issue of await keyboardPass(page)) add('WARN', `Keyboard: ${issue}`, where);
      }
      await context.close();
    }
  }

  // Reduced-motion smoke test at the widest viewport: nothing in the first viewport may stay transparent.
  const reduceContext = await browser.newContext({ viewport: { width: widest, height: heightFor(widest) }, reducedMotion: 'reduce' });
  const reducePage = await reduceContext.newPage();
  try {
    await reducePage.goto(url, { waitUntil: 'domcontentloaded', timeout });
    await reducePage.waitForTimeout(600);
    const hidden = await reducePage.evaluate(() => [...document.querySelectorAll('h1,h2,h3,p,li,img,a,button,[role="button"]')]
      .filter(element => {
        const box = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return box.width > 0 && box.height > 0 && box.top < innerHeight && box.bottom > 0 && Number(style.opacity) < 0.05 && style.visibility !== 'hidden';
      }).slice(0, 8).map(element => `${element.tagName.toLowerCase()}: ${(element.textContent || element.getAttribute('alt') || '').trim().slice(0, 28)}`));
    if (hidden.length) add('FAIL', `Reduced-motion mode leaves visible content transparent: ${hidden.join(' | ')}`, `${widest}px, reduce`);
  } catch (error) {
    add('WARN', `Reduced-motion smoke test could not complete: ${error.message.split('\n')[0].slice(0, 180)}`);
  } finally {
    await reduceContext.close();
  }
} catch (error) {
  add('FAIL', `Checker runtime error: ${(error.stack ?? error.message).split('\n').slice(0, 3).join(' | ')}`);
} finally {
  await browser.close().catch(() => {});
  if (localServer) await localServer.close().catch(() => {});
}

// "<message> (also 390px, dark) [1440px, light]": the trailing bracket stays parseable for kit/smoke.mjs.
for (const level of ['FAIL', 'WARN', 'INFO']) {
  for (const [message, places] of findings[level]) {
    const [first, ...rest] = places;
    report[level].push(first ? `${message}${rest.length ? ` (also ${rest.join('; ')})` : ''} [${first}]` : message);
  }
}
const summary = { fail: report.FAIL.length, warn: report.WARN.length, info: report.INFO.length, status: report.FAIL.length ? 'FAIL' : 'PASS_WITH_REVIEW' };
console.log('\nULTIMATE DESIGN — BROWSER AUDIT');
console.log(`Target: ${report.target}`);
console.log(`Viewports: ${report.widths.join(', ')} CSS px | schemes: ${report.schemes.join(', ')}`);
for (const level of ['FAIL', 'WARN', 'INFO']) {
  if (!report[level].length) continue;
  console.log(`\n${level} (${report[level].length})`);
  for (const message of report[level].slice(0, MAX_PRINTED)) console.log(`  - ${message}`);
  if (report[level].length > MAX_PRINTED) console.log(`  … ${report[level].length - MAX_PRINTED} more${reportPath ? ' in the JSON report' : ' (pass --report <file> to keep all)'}`);
}
console.log(`\nScreenshots: ${report.screenshots.length ? report.screenshots.join('\n  ') : 'none captured'}`);
console.log('Reminder: Read the screenshots and complete manual keyboard, screen-reader and zoom checks.');
await writeReport(summary);
console.log(`UD-CHECK: ${summary.status} — ${summary.fail} fail, ${summary.warn} warn, ${summary.info} info`);
if (report.FAIL.length) process.exitCode = 1;
