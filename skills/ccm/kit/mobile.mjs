#!/usr/bin/env node
// Native mobile acceptance (React Native / Expo / any iOS or Android app) through Maestro: the same features.json
// steps, translated to Maestro flows and run on a simulator, emulator or device that already has the app installed.
// Usage: node mobile.mjs [dir] [<ids> | --all] [--app-id com.example.app] [--generate-only] [--json]
// Config "mobile": { "appId": "com.example.app", "scheme": "myapp://", "clearState": true, "features": ["F1", "F4"] }
// Features opt in with "platforms": ["mobile"] (or are listed in config mobile.features / passed as ids).
// Step mapping: goto /x -> openLink scheme+x (or launchApp for "/") · click T -> tapOn · fill T = v -> tapOn + inputText
// · expect T -> assertVisible · expect no T -> assertNotVisible · expect visible|hidden T · press Enter|Back -> pressKey
// · back -> back · wait N -> waitForAnimationToEnd · reload -> launchApp (stopApp first). Text targets only ("text",
// text:, label:, placeholder:); testid:X -> id: X. Browser-only and HTTP steps are refused per feature (listed), never skipped.
// Flows are written to .maestro/ultron/<id>.yaml (commit them if useful). Running needs the Maestro CLI and a booted
// device with the app: otherwise the verdict is NOT_RUN(unavailable) with the generated files ready.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, findRoot, readConfig, runAsync, ultronDir, relPath, writeLog, PASS, FAIL, NOT_RUN, verdict, fmtVerdict, combine } from './_lib.mjs';
import { loadFeatures } from './_features.mjs';
import { parseStep } from './_flow.mjs';

const a = parseArgs(process.argv.slice(2), ['all', 'json', 'generate-only']);
const root = path.resolve(findRoot(a._.find((x) => fs.existsSync(x) && fs.statSync(x).isDirectory()) || process.cwd()));
const mc = readConfig(root).mobile || {};
const appId = a['app-id'] || mc.appId || detectAppId(root);
const say = (s) => { if (!a.json) console.log(s); };

function detectAppId(r) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(r, 'app.json'), 'utf8')); const e = j.expo || j;
    return (e.android && e.android.package) || (e.ios && e.ios.bundleIdentifier) || null;
  } catch { return null; }
}
const q = (s) => JSON.stringify(String(s));
function selector(target) {
  const t = String(target || '').trim();
  let m;
  if ((m = t.match(/^"(.*)"$/s))) return { text: m[1] };
  if ((m = t.match(/^(?:text|label|placeholder):\s*"?(.*?)"?$/s))) return { text: m[1] };
  if ((m = t.match(/^testid:\s*"?(.*?)"?$/s))) return { id: m[1] };
  return null; // css:, role:, alt: have no Maestro equivalent
}
const sel = (s) => (s.id !== undefined ? `{ id: ${q(s.id)} }` : q(s.text));

export function toMaestro(feature, { appId: id, scheme = '', clearState = true } = {}) {
  const out = [`appId: ${id}`, `name: ${q(`${feature.id} ${feature.title || ''}`.trim())}`, '---'];
  const problems = [];
  out.push(clearState ? '- launchApp:\n    clearState: true' : '- launchApp');
  const all = [...(feature.before || []), ...(feature.steps || []), ...(feature.after || [])];
  if (all.length && /^goto\s+\/?\s*$/.test(String(all[0]).trim())) all.shift(); // the app was just launched on its start screen
  for (const raw of all) {
    const s = parseStep(raw);
    const bad = (why) => problems.push(`"${raw}": ${why}`);
    if (s.kind === 'http') { bad('HTTP steps run in flow.mjs, not on a device'); continue; }
    if (s.kind !== 'ui') { bad('not a valid step'); continue; }
    switch (s.verb) {
      case 'goto': if (s.value === '/' || !s.value) out.push('- launchApp'); else if (scheme) out.push(`- openLink: ${q(scheme.replace(/\/+$/, '') + '/' + String(s.value).replace(/^\/+/, ''))}`); else bad('goto needs config mobile.scheme for deep links'); break;
      case 'click': { const t = selector(s.target); if (t) out.push(`- tapOn: ${sel(t)}`); else bad('target has no Maestro selector (use "text" or testid:)'); break; }
      case 'fill': { const t = selector(s.target); if (t) out.push(`- tapOn: ${sel(t)}`, `- eraseText`, `- inputText: ${q(s.value)}`); else bad('target has no Maestro selector'); break; }
      case 'expect': { const t = selector(s.target); if (t) out.push(`- assertVisible: ${sel(t)}`); else bad('only text or testid expectations map to Maestro'); break; }
      case 'expect-no': { const t = selector(s.target); if (t) out.push(`- assertNotVisible: ${sel(t)}`); else bad('only text or testid expectations map to Maestro'); break; }
      case 'expect-state': { const t = selector(s.target); if (t && s.state === 'visible') out.push(`- assertVisible: ${sel(t)}`); else if (t && s.state === 'hidden') out.push(`- assertNotVisible: ${sel(t)}`); else bad(`expect ${s.state} has no Maestro equivalent`); break; }
      case 'press': if (/^(enter|back|home|backspace)$/i.test(s.value)) out.push(`- pressKey: ${s.value[0].toUpperCase()}${s.value.slice(1).toLowerCase()}`); else bad(`key ${s.value} not supported`); break;
      case 'back': out.push('- back'); break;
      case 'wait': out.push('- waitForAnimationToEnd'); break;
      case 'reload': out.push(`- stopApp`, '- launchApp'); break;
      default: bad(`"${s.verb}" is browser-only`);
    }
  }
  return { yaml: out.join('\n') + '\n', problems };
}

async function main() {
  const L = loadFeatures(root);
  if (!L.ok) return done(verdict(NOT_RUN, 'empty', L.error));
  const ids = a._.filter((x) => !fs.existsSync(x));
  const pick = L.list.filter((f) => (ids.length ? ids.includes(f.id) : a.all || (Array.isArray(f.platforms) && f.platforms.includes('mobile')) || (mc.features || []).includes(f.id)));
  if (!pick.length) return done(verdict(NOT_RUN, 'not_applicable', 'no mobile features (add "platforms": ["mobile"] to a feature, list ids, or --all)'));
  if (!appId) return done(verdict(NOT_RUN, 'unavailable', 'no app id: set config mobile.appId or android.package/ios.bundleIdentifier in app.json'));
  const dir = path.join(root, '.maestro', 'ultron'); fs.mkdirSync(dir, { recursive: true });
  const rows = [];
  for (const f of pick) {
    const { yaml, problems } = toMaestro(f, { appId, scheme: mc.scheme || '', clearState: mc.clearState !== false });
    if (problems.length) { rows.push({ id: f.id, name: f.id, ...verdict(FAIL, null, `steps without a mobile mapping: ${problems.join('; ').slice(0, 300)}`) }); continue; }
    const file = path.join(dir, `${f.id}.yaml`); fs.writeFileSync(file, yaml);
    rows.push({ id: f.id, name: f.id, file: relPath(root, file), ...verdict(NOT_RUN, 'skipped', 'generated') });
  }
  const runnable = rows.filter((r) => r.file);
  if (a['generate-only'] || !runnable.length) return done(rows.some((r) => r.state === FAIL) ? verdict(FAIL, null, 'some features cannot run on a device') : verdict(NOT_RUN, 'skipped', `--generate-only: ${runnable.length} flow(s) in ${relPath(root, dir)}`), rows);
  const probe = await runAsync('maestro', ['--version'], { cwd: root, timeoutMs: 60_000 });
  const unmappable = rows.filter((r) => r.state === FAIL).map((r) => r.id);
  if (probe.spawnError || probe.code !== 0) return done(unmappable.length ? verdict(FAIL, null, `${unmappable.join(', ')} cannot run on a device; Maestro CLI is not installed for the rest`) : verdict(NOT_RUN, 'unavailable', `Maestro CLI not installed (https://maestro.mobile.dev); flows are ready in ${relPath(root, dir)}`), rows);
  for (const r of runnable) {
    const res = await runAsync('maestro', ['test', '--format', 'junit', '--output', path.join(ultronDir(root, 'reports'), `maestro-${r.id}.xml`), path.join(root, r.file)], { cwd: root, timeoutMs: 600_000 });
    const log = path.join(ultronDir(root, 'logs'), `maestro-${r.id}.log`); writeLog(log, res.out);
    Object.assign(r, res.timedOut ? verdict(NOT_RUN, 'inconclusive', 'timed out') : /no (connected )?devices?|device not found|Unable to launch app|not installed/i.test(res.out) ? verdict(NOT_RUN, 'unavailable', 'no booted device with the app installed') : res.code === 0 ? verdict(PASS) : verdict(FAIL, null, `exit ${res.code}`), { log: relPath(root, log) });
  }
  return done(combine(rows), rows);
}
function done(v, rows = []) {
  for (const r of rows) say(`${fmtVerdict(r).padEnd(22)} ${r.id}${r.detail ? ` · ${r.detail}` : ''}${r.file ? ` · ${r.file}` : ''}`);
  if (a.json) console.log(JSON.stringify({ verdict: v, features: rows }));
  else say(`mobile: ${fmtVerdict(v)}${v.detail ? ` · ${v.detail}` : ''}`);
  process.exitCode = v.state === PASS ? 0 : v.state === FAIL ? 1 : 2;
}
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) await main();
