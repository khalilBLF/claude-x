import assert from 'node:assert/strict';
import test from 'node:test';
import { colorStops, detectGenericTells, isVioletGradient, primaryFace, rgbToOklch } from '../scripts/lib/generic-tells.mjs';

test('OKLCH conversion matches published Tailwind hues', () => {
  // Tailwind v4 publishes indigo-500 as oklch(58.5% .233 277.117) and blue-500 as oklch(62.3% .214 259.815).
  assert.ok(Math.abs(rgbToOklch([99, 102, 241]).h - 277.1) < 1);
  assert.ok(Math.abs(rgbToOklch([59, 130, 246]).h - 259.8) < 1);
  assert.equal(colorStops('#fff').length, 1);
  assert.equal(colorStops('rgba(10, 10, 10, 0.05)').length, 0, 'near-transparent stops are ignored');
});

test('violet gradients are flagged; blue-green and neutral gradients are not', () => {
  assert.equal(isVioletGradient('linear-gradient(135deg, rgb(99, 102, 241) 0%, rgb(168, 85, 247) 100%)'), true);
  assert.equal(isVioletGradient('linear-gradient(in oklab, oklch(0.6 0.25 293), oklch(0.7 0.2 350))'), true);
  assert.equal(isVioletGradient('linear-gradient(rgb(59, 130, 246), rgb(16, 185, 129))'), false);
  assert.equal(isVioletGradient('linear-gradient(rgb(240, 240, 240), rgb(200, 200, 200))'), false);
  assert.equal(isVioletGradient('rgb(99, 102, 241)'), false, 'a flat colour is not a gradient');
});

test('primary face is read from a computed font-family list', () => {
  assert.equal(primaryFace('"Inter Variable", system-ui, sans-serif'), 'inter variable');
  assert.equal(primaryFace(''), '');
});

test('a generic page produces review prompts for each tell', () => {
  const tells = detectGenericTells({
    gradients: ['linear-gradient(90deg, rgb(99, 102, 241), rgb(168, 85, 247))'],
    textGradients: 1,
    blurPanels: 4,
    bodyFont: 'Inter, sans-serif',
    displayFont: 'Inter, sans-serif',
    centered: { centered: 9, total: 10 },
    cardGroups: [3, 3],
    radii: Array(10).fill(16),
    emojiIcons: 3,
  });
  for (const tag of ['T1', 'T2', 'T3', 'T4', 'T5', 'T6']) assert.ok(tells.some(tell => tell.includes(`(${tag})`) || tell.includes(`§4 ${tag}`)), `missing ${tag}`);
});

test('a directed page produces no prompts', () => {
  const tells = detectGenericTells({
    gradients: ['linear-gradient(rgb(245, 238, 225), rgb(232, 220, 200))'],
    textGradients: 0,
    blurPanels: 1,
    bodyFont: '"Readex Pro", "Noto Naskh Arabic", sans-serif',
    displayFont: '"Markazi Text", serif',
    centered: { centered: 1, total: 20 },
    cardGroups: [3],
    radii: [2, 2, 0, 6, 2, 2, 24, 2, 2],
    emojiIcons: 0,
  });
  assert.deepEqual(tells, []);
  assert.deepEqual(detectGenericTells(), [], 'missing facts never throw');
});
