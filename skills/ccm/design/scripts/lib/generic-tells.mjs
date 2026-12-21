/**
 * Generic-UI "tells" classifier for ud-check.
 * Pure functions: the browser collects raw computed-style facts, Node classifies them.
 * Every result is a review prompt (INFO), never a defect: a tell can be a deliberate choice.
 * See playbooks/anti-generic-art-direction.md §4 for the reasoning behind each tell.
 */

/** Stock marketing phrases that signal unspecific copy (tell T7). A prompt to review, never auto-removed. */
export const SLOP_TERMS = /\b(delv(e|ing)|tapestry|testament to|embark|beacon|multifaceted|paradigm|myriad|plethora|meticulous|elevate|unlock the|unleash|empower|harness the|supercharge|seamless(ly)?|effortless(ly)?|cutting-edge|revolutioni[sz]e|game-?chang|state-of-the-art|best-in-class|world-class|next-level|synergy|leverage|reimagine|unparalleled|in today's fast-paced|look no further|one-stop shop|at your fingertips|lorem ipsum)\b/i;

// Faces that dominate generated UI. Using one is fine when the direction contract says why.
export const DEFAULT_FACES = [
  'inter', 'inter variable', 'roboto', 'arial', 'helvetica', 'helvetica neue', 'open sans', 'lato',
  'poppins', 'montserrat', 'space grotesk', 'plus jakarta sans', 'dm sans', 'geist', 'geist sans',
  'system-ui', '-apple-system', 'blinkmacsystemfont', 'segoe ui', 'sans-serif', 'ui-sans-serif',
];

/** First family of a computed font-family list, lower-cased and unquoted. */
export function primaryFace(fontFamily = '') {
  return String(fontFamily).split(',')[0].trim().replace(/^["']|["']$/g, '').toLowerCase();
}

const srgbToLinear = value => {
  const v = value / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};

/** sRGB 0–255 → OKLCH {l, c, h} (Björn Ottosson's Oklab matrices). */
export function rgbToOklch([r, g, b]) {
  const [lr, lg, lb] = [r, g, b].map(srgbToLinear);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
  const C = Math.hypot(A, B);
  let H = (Math.atan2(B, A) * 180) / Math.PI;
  if (H < 0) H += 360;
  return { l: L, c: C, h: H };
}

const num = token => {
  const value = Number.parseFloat(token);
  return token.trim().endsWith('%') ? value / 100 : value;
};

/** Extract OKLCH colour stops from a computed CSS value (rgb/rgba/oklch/oklab/hex). */
export function colorStops(cssValue = '') {
  const stops = [];
  const text = String(cssValue);
  for (const match of text.matchAll(/rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)/gi)) {
    const alpha = match[4] === undefined ? 1 : num(match[4]);
    if (alpha < 0.15) continue;
    stops.push(rgbToOklch([Number(match[1]), Number(match[2]), Number(match[3])]));
  }
  for (const match of text.matchAll(/oklch\(\s*([\d.]+%?)\s+([\d.]+)\s+([\d.]+)/gi)) {
    stops.push({ l: num(match[1]), c: Number(match[2]), h: Number(match[3]) });
  }
  for (const match of text.matchAll(/oklab\(\s*([\d.]+%?)\s+(-?[\d.]+)\s+(-?[\d.]+)/gi)) {
    const a = Number(match[2]);
    const b = Number(match[3]);
    let h = (Math.atan2(b, a) * 180) / Math.PI;
    if (h < 0) h += 360;
    stops.push({ l: num(match[1]), c: Math.hypot(a, b), h });
  }
  // Computed values keep color(srgb|display-p3 …) as written; P3 is read as sRGB (hue error of a few degrees).
  for (const match of text.matchAll(/color\(\s*(?:srgb|display-p3)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?\s*\)/gi)) {
    if (match[4] !== undefined && num(match[4]) < 0.15) continue;
    stops.push(rgbToOklch([1, 2, 3].map(i => Math.min(255, Math.max(0, Number(match[i]) * 255)))));
  }
  for (const match of text.matchAll(/#([0-9a-f]{6}|[0-9a-f]{3})\b/gi)) {
    const hex = match[1].length === 3 ? match[1].split('').map(ch => ch + ch).join('') : match[1];
    stops.push(rgbToOklch([0, 2, 4].map(i => Number.parseInt(hex.slice(i, i + 2), 16))));
  }
  return stops;
}

/** Indigo → violet → purple band in OKLCH hue (Tailwind indigo-500 ≈ 277, purple-500 ≈ 304; blue-500 ≈ 260 is excluded). */
export const isVioletStop = stop => stop.c >= 0.08 && stop.h >= 265 && stop.h <= 315;

export function isVioletGradient(cssValue = '') {
  if (!/gradient\(/i.test(cssValue)) return false;
  const stops = colorStops(cssValue);
  const saturated = stops.filter(stop => stop.c >= 0.08);
  return saturated.length >= 2 && saturated.some(isVioletStop);
}

/**
 * @param {object} facts collected in the page by ud-check
 *   gradients: string[] (computed background-image of large or text-clipped elements)
 *   textGradients: number, blurPanels: number, bodyFont: string, displayFont: string,
 *   centered: {centered:number,total:number}, cardGroups: number[] (size of each identical sibling group),
 *   radii: number[] (border-radius px of visible filled surfaces), emojiIcons: number
 * @returns {string[]} review prompts
 */
export function detectGenericTells(facts = {}) {
  const tells = [];
  const violet = (facts.gradients || []).filter(isVioletGradient).length;
  if (violet) tells.push(`indigo/violet/purple gradient on ${violet} large surface(s) — the most recognisable generated-UI colour habit; derive colour from the product's world (playbook §4 T1)`);
  if ((facts.textGradients || 0) > 0) tells.push(`gradient-clipped text (${facts.textGradients}) — a stock hero move; earn emphasis with type scale, weight or a real image instead (T1)`);
  if ((facts.blurPanels || 0) >= 3) tells.push(`${facts.blurPanels} backdrop-blur panels — glass used as a default material; keep it for one layer that truly floats over content (T2)`);
  const body = primaryFace(facts.bodyFont);
  const display = primaryFace(facts.displayFont);
  if (body && DEFAULT_FACES.includes(body) && (!display || display === body)) {
    tells.push(`single default face "${body}" for body and display — record why in the direction contract or pair a face with a distinct role (T3)`);
  }
  const { centered = 0, total = 0 } = facts.centered || {};
  if (total >= 8 && centered / total > 0.6) tells.push(`${Math.round((centered / total) * 100)}% of text blocks are centre-aligned — choose an alignment axis and hang content on it (T5)`);
  const groups = (facts.cardGroups || []).filter(size => size >= 3);
  if (groups.length >= 2) tells.push(`${groups.length} rows of identical sibling cards (sizes ${groups.join(', ')}) — vary structure by content type; not every list is a card grid (T4)`);
  const radii = (facts.radii || []).filter(radius => radius > 0);
  if (radii.length >= 8) {
    const counts = new Map();
    for (const radius of radii) counts.set(Math.round(radius), (counts.get(Math.round(radius)) || 0) + 1);
    const [mode, count] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    if (mode >= 12 && count / radii.length >= 0.85) tells.push(`${Math.round((count / radii.length) * 100)}% of filled surfaces share a ${mode}px radius — make corner shape a decision of the material, not a default (T4)`);
  }
  if ((facts.emojiIcons || 0) >= 2) tells.push(`${facts.emojiIcons} emoji used as icons in headings/controls — use one coherent icon family or none (T6)`);
  return tells;
}
