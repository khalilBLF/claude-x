#!/usr/bin/env node
// Version truth: what is actually installed, version traps, and where the real docs live.
// Your training data is older than these packages. Trust this output over memory.
// Usage: node stack.mjs [dir]
// Covers Node, Python, Go, Rust, Java/Kotlin, .NET, PHP, Ruby, Elixir, Dart/Flutter, Swift, C/C++ (CMake),
// PlatformIO / ESP-IDF / Arduino, browser extensions (MV3), Godot and Unity. Support dates checked 2026-12.
import fs from 'node:fs';
import path from 'node:path';
import { readPkg, readJsonc, readText, runSync, pythonBin, isPython, findRoot } from './_lib.mjs';

const root = path.resolve(process.argv.slice(2).find((x) => !x.startsWith('--')) || findRoot());
const pkg = readPkg(root);
others();
function others() {
  const has = (f) => fs.existsSync(path.join(root, f));
  const rd = (f) => readText(path.join(root, f));
  const tool = (cmd, args) => { const r = runSync(cmd, args, { cwd: root, timeout: 8000 }); return r.status === 0 ? (((r.stdout || '') + '\n' + (r.stderr || '')).split('\n').map((l) => l.trim()).find((l) => l && !/^Picked up /.test(l)) || '').slice(0, 120) : null; };
  const lines = []; const note = (n) => lines.push('NOTE ' + n); const warnL = (w) => lines.push('WARN ' + w);
  const first = (txt, re) => { const m = txt.match(re); return m ? m[1] : null; };
  if (has('go.mod')) {
    const g = rd('go.mod'); const gv = first(g, /^go\s+([\d.]+)/m);
    lines.push(`go: go.mod "go ${gv || '?'}"${first(g, /^toolchain\s+(\S+)/m) ? ' toolchain ' + first(g, /^toolchain\s+(\S+)/m) : ''} | installed: ${tool('go', ['version']) || 'go not on PATH'}`);
    note('go: the go directive is the minimum language version and Go >= 1.21 downloads the toolchain it names; loop variables are per-iteration since 1.22; use log/slog, errors.Is/As, context on every I/O call; "go vet ./..." and "go test -race ./..." are the gate.');
  }
  if (has('Cargo.toml')) {
    const c = rd('Cargo.toml');
    lines.push(`rust: edition ${first(c, /^edition\s*=\s*"(\d+)"/m) || '?'}${first(c, /^rust-version\s*=\s*"([^"]+)"/m) ? ', rust-version ' + first(c, /^rust-version\s*=\s*"([^"]+)"/m) : ''} | installed: ${tool('rustc', ['--version']) || 'rustc not on PATH'}`);
    note('rust: gate is "cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test"; every unsafe block needs a // SAFETY: comment; edition 2024 needs Rust >= 1.85.');
  }
  const gradle = rd('build.gradle.kts') || rd('build.gradle'); const pom = rd('pom.xml');
  if (gradle || pom) {
    const boot = first(gradle, /org\.springframework\.boot['"]?\)?\s*version\s*['"]([\d.]+)/) || first(pom, /<artifactId>spring-boot-starter-parent<\/artifactId>\s*<version>([\d.]+)/);
    const kt = first(gradle, /kotlin\(["']jvm["']\)\s*version\s*["']([\d.]+)/) || first(gradle, /org\.jetbrains\.kotlin[^'"]*['"]\)?\s*version\s*['"]([\d.]+)/);
    const jv = first(gradle, /languageVersion(?:\.set)?\s*(?:=|\()\s*JavaLanguageVersion\.of\((\d+)\)/) || first(pom, /<(?:java\.version|maven\.compiler\.release)>(\d+)</);
    lines.push(`jvm: ${gradle ? 'gradle' : 'maven'}${jv ? ', java ' + jv : ''}${kt ? ', kotlin ' + kt : ''}${boot ? ', spring boot ' + boot : ''} | installed: ${tool('java', ['-version']) || 'java not on PATH'}`);
    if (boot && parseInt(boot, 10) >= 3) note('spring boot >= 3: jakarta.* imports (not javax.*), Java 17+; prefer constructor injection and @ConfigurationProperties records; run with the wrapper (./gradlew, ./mvnw), never a global gradle/mvn.');
    if (has('gradlew') || has('mvnw')) note('use the wrapper (./gradlew or ./mvnw) so the build uses the project\'s pinned Gradle/Maven version.');
  }
  const csproj = (() => { try { return fs.readdirSync(root).filter((f) => /\.(cs|fs)proj$/.test(f)).map((f) => rd(f)).join('\n'); } catch { return ''; } })();
  if (csproj || has('global.json') || has('Directory.Build.props')) {
    const tfms = [...new Set([...(csproj + rd('Directory.Build.props')).matchAll(/<TargetFrameworks?>([^<]+)</g)].flatMap((m) => m[1].split(';')))];
    const sdk = first(rd('global.json'), /"version"\s*:\s*"([^"]+)"/);
    lines.push(`dotnet: target ${tfms.join(', ') || '?'}${sdk ? ', global.json sdk ' + sdk : ''} | installed: ${tool('dotnet', ['--version']) || 'dotnet not on PATH'}`);
    const old = tfms.filter((t) => /^net(\d+)\./.test(t) && parseInt(t.slice(3), 10) < 10);
    if (old.length) warnL(`dotnet ${old.join(', ')}: .NET 8 and 9 reached end of support on 2026-11-10 (earlier versions before that); move to net10.0 (LTS, supported to 2028-11) unless the user decided otherwise.`);
  }
  if (has('composer.json')) {
    let c = {}; try { c = JSON.parse(rd('composer.json')); } catch {}
    const req = { ...(c.require || {}) };
    lines.push(`php: require php ${req.php || '?'}${req['laravel/framework'] ? ', laravel ' + req['laravel/framework'] : ''}${req['symfony/framework-bundle'] ? ', symfony ' + req['symfony/framework-bundle'] : ''} | installed: ${tool('php', ['-v']) || 'php not on PATH'}`);
    const pv = first(String(req.php || ''), /(\d+\.\d+)/);
    if (pv && parseFloat(pv) < 8.2) warnL(`php ${req.php}: PHP 8.1 and older get no security fixes; 8.2 security support ends 2026-12-31. Target 8.3+ (php.net/supported-versions).`);
    note('php: declare(strict_types=1), typed properties, PDO/Eloquent bindings only (never concatenated SQL), run phpstan/psalm and the test suite through composer scripts.');
  }
  if (has('Gemfile')) {
    const g = rd('Gemfile');
    lines.push(`ruby: ${first(g, /^ruby\s+["']([^"']+)/m) ? 'ruby ' + first(g, /^ruby\s+["']([^"']+)/m) : 'ruby ?'}${first(g, /gem\s+["']rails["']\s*,\s*["']([^"']+)/) ? ', rails ' + first(g, /gem\s+["']rails["']\s*,\s*["']([^"']+)/) : ''} | installed: ${tool('ruby', ['-v']) || 'ruby not on PATH'}`);
    note('ruby: run everything through bundle exec; strong params and parameterized ActiveRecord queries; rubocop + the test suite are the gate.');
  }
  if (has('mix.exs')) {
    const m = rd('mix.exs');
    lines.push(`elixir: ${first(m, /elixir:\s*"([^"]+)"/) || '?'}${/:phoenix/.test(m) ? ', phoenix ' + (first(m, /\{:phoenix,\s*"([^"]+)"/) || '?') : ''} | installed: ${tool('elixir', ['--version'])?.replace(/\s+/g, ' ') || 'elixir not on PATH'}`);
    note('elixir: "mix format --check-formatted && mix compile --warnings-as-errors && mix test" is the gate; let processes crash under supervision instead of rescuing everything.');
  }
  if (has('pubspec.yaml')) {
    const pb = rd('pubspec.yaml');
    lines.push(`dart: sdk ${first(pb, /sdk:\s*["']?([^"'\n]+)/) || '?'}${/flutter:\s*\n\s+sdk:\s*flutter/.test(pb) ? ' (flutter app)' : ''} | installed: ${tool('flutter', ['--version']) || tool('dart', ['--version']) || 'flutter/dart not on PATH'}`);
    note('flutter/dart: "dart format --set-exit-if-changed . && flutter analyze && flutter test"; add packages with "flutter pub add" so versions resolve against the SDK; never edit pubspec.lock by hand.');
  }
  if (has('Package.swift')) lines.push(`swift: tools-version ${first(rd('Package.swift'), /swift-tools-version:\s*([\d.]+)/) || '?'} | installed: ${tool('swift', ['--version']) || 'swift not on PATH (needs macOS or a Linux toolchain)'}`);
  if (has('CMakeLists.txt') && !has('platformio.ini')) {
    const cm = rd('CMakeLists.txt');
    lines.push(`cmake: minimum ${first(cm, /cmake_minimum_required\s*\(\s*VERSION\s+([\d.]+)/i) || '?'}${first(cm, /CMAKE_CXX_STANDARD\s+(\d+)/) ? ', C++' + first(cm, /CMAKE_CXX_STANDARD\s+(\d+)/) : ''}${first(cm, /CMAKE_C_STANDARD\s+(\d+)/) ? ', C' + first(cm, /CMAKE_C_STANDARD\s+(\d+)/) : ''}${/idf\.cmake|\$ENV\{IDF_PATH\}/.test(cm) ? ' (ESP-IDF project)' : ''}${/pico_sdk_import/.test(cm) ? ' (Pico SDK project)' : ''} | installed: ${tool('cmake', ['--version']) || 'cmake not on PATH'}`);
    note('native: build in a separate dir (cmake -S . -B build), export compile_commands.json, run sanitizers (-fsanitize=address,undefined) in debug tests; warnings as errors in CI.');
  }
  if (has('platformio.ini')) {
    const pio = rd('platformio.ini');
    const envs = [...pio.matchAll(/^\[env:([^\]]+)\]/gm)].map((m) => m[1]);
    lines.push(`platformio: envs ${envs.join(', ') || '?'} | platform ${[...new Set([...pio.matchAll(/^\s*platform\s*=\s*(\S+)/gm)].map((m) => m[1]))].join(', ') || '?'} | framework ${[...new Set([...pio.matchAll(/^\s*framework\s*=\s*(\S+)/gm)].map((m) => m[1]))].join(', ') || '?'} | board ${[...new Set([...pio.matchAll(/^\s*board\s*=\s*(\S+)/gm)].map((m) => m[1]))].join(', ') || '?'}`);
    if (!/^\s*platform\s*=\s*\S+@/m.test(pio)) note('platformio: pin the platform version (platform = espressif32@<version>) and lib_deps versions; an unpinned platform changes the Arduino/IDF core under you on the next build.');
    note('firmware: "pio run" builds without hardware; uploading, erasing flash or burning fuses touches a physical device and is confirmed by the user each time (the ultron guard asks).');
  }
  if (has('idf_component.yml') || has('main/idf_component.yml') || has('sdkconfig') || has('dependencies.lock')) {
    const lock = rd('dependencies.lock');
    lines.push(`esp-idf: ${first(lock, /idf:\s*\n\s*(?:component_hash:.*\n\s*)?(?:source:[\s\S]*?)?version:\s*([\d.]+)/) ? 'locked idf ' + first(lock, /idf:\s*\n\s*(?:component_hash:.*\n\s*)?(?:source:[\s\S]*?)?version:\s*([\d.]+)/) : 'idf version not locked'} | installed: ${tool('idf.py', ['--version']) || 'idf.py not on PATH (run export.sh first)'}`);
  }
  try { if (fs.readdirSync(root).some((f) => f.endsWith('.ino')) && !has('platformio.ini')) note('arduino sketch: build with arduino-cli compile --fqbn <board> (pin the core version with arduino-cli core install <core>@<version>); keep loop() non-blocking (millis(), no long delay()).'); } catch {}
  if (has('manifest.json')) {
    let m = null; try { m = JSON.parse(rd('manifest.json')); } catch {}
    if (m && m.manifest_version) {
      lines.push(`browser extension: manifest_version ${m.manifest_version}, ${m.name || '?'} ${m.version || ''}`);
      if (m.manifest_version < 3) warnL('manifest_version 2: Chrome no longer runs MV2 extensions; migrate to MV3 (service worker background, declarativeNetRequest, no remote code).');
    }
  }
  if (has('project.godot')) lines.push(`godot: ${first(rd('project.godot'), /config\/features=PackedStringArray\(([^)]*)\)/) || 'features ?'} | installed: ${tool('godot', ['--version']) || 'godot not on PATH (headless export/tests need it)'}`);
  if (has('ProjectSettings/ProjectVersion.txt')) lines.push(`unity: ${first(rd('ProjectSettings/ProjectVersion.txt'), /m_EditorVersion:\s*(\S+)/) || '?'} (open with exactly this editor version; upgrading the editor rewrites assets)`);
  for (const l of lines) console.log(l);
  globalThis.__otherStacks = lines.length;
}
// ---------- Python ----------
if (isPython(root)) {
  const py = pythonBin(root);
  const KEYP = ['fastapi', 'starlette', 'pydantic', 'sqlalchemy', 'sqlmodel', 'alembic', 'uvicorn', 'django', 'flask', 'httpx', 'httpx2', 'pytest', 'ruff', 'mypy', 'aiogram', 'python-telegram-bot', 'openai', 'anthropic', 'langchain'];
  const r = runSync(py, ['-c', `import importlib.metadata as m, json, sys\nout={}\nfor n in ${JSON.stringify(KEYP)}:\n  try: out[n]=m.version(n)\n  except Exception: pass\nprint(json.dumps({'py': sys.version.split()[0], 'pk': out}))`], { cwd: root, timeout: 20_000 });
  let info = null; try { info = JSON.parse(r.stdout); } catch {}
  if (!info) console.log(`python: could not inspect packages with ${py} (create a venv: python -m venv .venv)`);
  else {
    console.log(`python ${info.py} (${py}) | ` + (Object.entries(info.pk).map(([k, v]) => `${k} ${v}`).join(' | ') || 'no key packages installed'));
    const maj = (n) => parseInt(String(info.pk[n] || '0').split('.')[0], 10); const mn = (n) => String(info.pk[n] || '0').split('.').map(Number);
    if (info.pk.fastapi) console.log('NOTE fastapi: use lifespan= (on_event is deprecated); Annotated[..., Depends()] for dependencies; response_model for output shaping.');
    if (info.pk.starlette && (mn('starlette')[0] > 1 || (mn('starlette')[0] === 1 && mn('starlette')[1] >= 10)) && !info.pk.httpx2) console.log('NOTE starlette>=1.10: TestClient warns with httpx; install httpx2 for tests (verified 2026-11).');
    if (maj('pydantic') >= 2) console.log('NOTE pydantic v2: model_dump()/model_validate(), field_validator, ConfigDict; v1 .dict()/@validator are deprecated.');
    if (maj('sqlalchemy') >= 2) console.log('NOTE sqlalchemy 2.x: select() + session.execute/scalars, Mapped[...] + mapped_column; no legacy Query API in new code.');
    if (info.pk.aiogram && maj('aiogram') >= 3) console.log('NOTE aiogram 3: Router + Dispatcher, filters as F.text etc.; v2 executor/dp.message_handler patterns are gone.');
    if (Number(info.py.split('.')[1]) < 10) console.log('WARN old Python: 3.9 and older are end of life (no security fixes) and most current libraries need >= 3.10');
  }
  if (!pkg) { console.log('NOTE Unsure about an API in the installed version: read the package docs/types in the venv (site-packages/<pkg>), not memory.'); process.exit(0); }
}
if (!pkg) { if (!globalThis.__otherStacks) console.log('stack: no project manifest found (package.json, pyproject.toml, go.mod, Cargo.toml, *.csproj, pom.xml/build.gradle, composer.json, Gemfile, mix.exs, pubspec.yaml, Package.swift, CMakeLists.txt, platformio.ini, manifest.json, project.godot)'); process.exit(0); }
const declared = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
const inst = (name) => { const j = readJsonc(path.join(root, 'node_modules', name, 'package.json')); return j ? j.version : null; };
const major = (v) => (v ? parseInt(String(v).replace(/^[^\d]*/, ''), 10) : NaN);
const mm = (v) => (v ? String(v).split('.').slice(0, 2).join('.') : '');

const KEY = ['next', 'react', 'react-dom', 'typescript', 'tailwindcss', 'prisma', '@prisma/client', 'drizzle-orm', 'zod',
  'vitest', 'jest', '@playwright/test', 'playwright', 'eslint', 'expo', 'react-native', 'express', 'fastify', 'hono',
  'next-auth', 'better-auth', '@tanstack/react-query', 'stripe', 'vite', 'svelte', 'vue', 'nuxt', 'astro'];
const found = KEY.filter((k) => declared[k] || inst(k));
const out = [];
const nodeV = process.versions.node;
out.push(`node ${nodeV}${major(nodeV) < 22 ? '  (WARN: Node 20 and older are end of life since 2026-04-30; use 22 or 24 LTS)' : ''}`);
out.push(found.map((k) => `${k} ${inst(k) || 'not-installed'}${declared[k] && /^[\^~]/.test(declared[k]) ? '~' : ''}`).join(' | ') || 'no key packages');

const warn = [];
// Pre-releases installed by accident (npm "latest" tags sometimes point at an rc).
for (const k of Object.keys(declared)) { const v = inst(k); if (v && /-(rc|beta|alpha|canary|next|dev|insiders)/i.test(v)) warn.push(`PRERELEASE ${k}@${v}: pin a stable version unless the user asked for it`); }
// Packages that must move together.
const pairs = [['react', 'react-dom', 'exact'], ['prisma', '@prisma/client', 'mm'], ['next', 'eslint-config-next', 'mm'],
  ['tailwindcss', '@tailwindcss/postcss', 'mm'], ['tailwindcss', '@tailwindcss/vite', 'mm'], ['vitest', '@vitest/coverage-v8', 'mm'],
  ['@playwright/test', 'playwright', 'exact'], ['expo', 'react-native', 'skip']];
for (const [x, y, mode] of pairs) {
  const vx = inst(x), vy = inst(y);
  if (!vx || !vy || mode === 'skip') continue;
  if ((mode === 'exact' && vx !== vy) || (mode === 'mm' && mm(vx) !== mm(vy))) warn.push(`MISMATCH ${x}@${vx} vs ${y}@${vy}: install both at the same version`);
}
for (const k of found) if (declared[k] && !inst(k)) warn.push(`MISSING ${k} declared but not installed: run npm install`);

// Notes verified against real packages (2026-11). Printed only when the installed major matches.
const notes = [];
const nextV = inst('next');
if (major(nextV) >= 16) {
  notes.push('next>=16: middleware.ts is now proxy.ts; params, searchParams, cookies(), headers() are async (await them).');
  const cfg = ['next.config.ts', 'next.config.mjs', 'next.config.js'].map((f) => path.join(root, f)).find((f) => fs.existsSync(f));
  const cfgTxt = cfg ? fs.readFileSync(cfg, 'utf8') : '';
  if (/cacheComponents\s*:\s*true/.test(cfgTxt)) notes.push("next cacheComponents ON: request-time/uncached data must render inside <Suspense> or use 'use cache' (docs: 01-app/01-getting-started/08-caching.md). No Date.now()/Math.random() in prerendered output.");
}
if (fs.existsSync(path.join(root, 'node_modules/next/dist/docs'))) notes.push('next docs bundled: node_modules/next/dist/docs (grep -rl "<topic>" there, read only the matching section). AGENTS.md says the same.');
if (major(inst('tailwindcss')) >= 4) notes.push('tailwind>=4: CSS-first config (@import "tailwindcss"; @theme {...}); no tailwind.config.js needed. Logical utilities ms-/me-/ps-/pe-/start-/end- and rtl: variant work.');
if (major(inst('prisma') || inst('@prisma/client')) >= 7) notes.push("prisma>=7: generator 'prisma-client' with required output (import from that path), prisma.config.ts holds the DB url, .env not auto-loaded (use dotenv), a driver adapter is required (SQLite: @prisma/adapter-better-sqlite3, Postgres: @prisma/adapter-pg), ESM.");
if (major(inst('zod')) >= 4) notes.push('zod>=4: custom errors via { error: "..." } ({ message } still works); v3 errorMap is silently IGNORED; use z.email()/z.url() (z.string().email() is deprecated).');
if (major(inst('react')) >= 19) notes.push('react>=19: use Actions/useActionState for forms, ref is a normal prop (forwardRef not needed).');
const expoV = inst('expo') || declared.expo;
if (expoV) notes.push(`expo SDK ${major(expoV)}: install native deps with "npx expo install <pkg>" (picks SDK-compatible versions), never plain npm i; docs for this SDK: https://docs.expo.dev/versions/v${major(expoV)}.0.0/ and https://docs.expo.dev/llms.txt; check with "npx expo-doctor".`);
if (fs.existsSync(path.join(root, 'AGENTS.md'))) notes.push('AGENTS.md exists: framework authors\' guidance for agents. Read it before writing framework code; it beats your memory.');
if (fs.existsSync(path.join(root, 'AGENTS.md')) && !fs.existsSync(path.join(root, 'CLAUDE.md'))) notes.push('AGENTS.md present: Claude Code reads it only while no CLAUDE.md or CLAUDE.local.md exists (v2.1.277+); when you create CLAUDE.md, make its first line "@AGENTS.md" so both load.');
notes.push('Unsure about any API of a major newer than you know: read node_modules/<pkg>/README.md or its .d.ts types, not memory.');

console.log(out.join('\n'));
for (const w of warn) console.log('WARN ' + w);
for (const n of notes) console.log('NOTE ' + n);
console.log(`stack: ${found.length} key packages, ${warn.length} warnings`);
process.exit(0);
