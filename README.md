<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.svg">
    <img alt="Claude X: the engineering harness that proves its work. 100 expert domains, 1,147 bug detectors, 62 of 62 attacks held." src="docs/assets/hero-light.svg" width="100%">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/khalilBLF/claude-x/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/khalilBLF/claude-x?label=release&color=257de0"></a>
  <img alt="Claude Code plugin" src="https://img.shields.io/badge/Claude%20Code-plugin-257de0">
  <img alt="100 domains" src="https://img.shields.io/badge/domains-100-257de0">
  <img alt="1147 probes" src="https://img.shields.io/badge/bug%20detectors-1%2C147-257de0">
  <img alt="Tests" src="https://img.shields.io/badge/tests-117%2F118%20pass-008a17">
  <a href="LICENSE"><img alt="MIT" src="https://img.shields.io/badge/license-MIT-57606a"></a>
</p>

<p align="center">
  <a href="#install-in-30-seconds">Install</a> ·
  <a href="#why-claude-x">Why</a> ·
  <a href="#what-you-get">What you get</a> ·
  <a href="#measured-not-promised">Numbers</a> ·
  <a href="#100-expert-domains">Domains</a> ·
  <a href="README.ar.md">العربية</a>
</p>

---

**Claude X turns Claude Code into an engineer that shows its work.** It routes every task to the right expert playbook out of 100, points Claude at the exact lines most likely to be wrong, and blocks the word "done" until a test, a gate or a real browser run proves it. Everything it claims below was measured by scripts in this repository.

## Install in 30 seconds

**Claude Code (terminal or desktop):**

```
/plugin marketplace add khalilBLF/claude-x
/plugin install cx@cx
```

**Claude Code on the web or the phone app:** download `cx-plugin-v10.0.0.zip` from the [latest release](https://github.com/khalilBLF/claude-x/releases/latest), then upload it in claude.ai under Customize → Plugins → Upload plugin.

Then just ask: *"build me a store with Arabic and card payments"*, *"this test still fails"*, *"is it ready to launch?"*, or type `/cx`.

## Why Claude X

AI coding agents fail in three expensive ways. Claude X is built against each one.

| The failure | What Claude X does about it |
|---|---|
| **"Done!" with nothing proven** | A Stop hook re-runs the gate when code changed and refuses to finish on FAIL. Features live in `features.json` with executable acceptance steps; only a passing run marks one verified. |
| **Generic code that misses the field's traps** | 100 domain playbooks written like a senior specialist's notes: versions checked in December 2026, thresholds, failure catalogs, and 1,147 detectors that point to `file:line` before Claude edits. |
| **Burning context on noise** | Hooks squeeze tool output without losing a single failing test or error location, read one function instead of a whole file, and refuse to re-read what did not change. |

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/pipeline-dark.svg">
    <img alt="How a task runs: Route, Probe, Build, Prove, Deliver." src="docs/assets/pipeline-light.svg" width="100%">
  </picture>
</p>

## What you get

| | |
|---|---|
| **Six workflows** | BUILD, FEATURE, FIX, REFACTOR, AUDIT and SHIP, each a short procedure with decision points, plus RESUME for long builds. |
| **Proof tools** | `gate` (typecheck, lint, test, build in JS/TS, Python, Go, Rust, JVM, .NET, PHP), `flow` (acceptance steps in a real browser), `redgreen` (a bug-fix test must fail before the fix and pass after), `mutate` (plants bugs on your changed lines to see what the tests miss), `flaky`, `bisect`, `smoke`, `preflight`. |
| **Guards** | Secret files are never read, destructive commands and installs of unknown packages need a yes, foreground servers and watchers are blocked. 62 of 62 red-team attacks held. |
| **Honest verdicts** | Every check reports PASS, FAIL or NOT_RUN with a reason. A check that could not run is never reported as passed. |
| **Design subsystem** | Playbooks for interfaces that do not look AI-made, WCAG-strict contrast checks, Arabic and RTL rules. |
| **Four languages** | Tasks are routed from English, French, Arabic and Algerian darja. |

## Measured, not promised

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/tokens-dark.svg">
    <img alt="Context savings: test suite through tst.mjs 99 times smaller, re-reading an unchanged file 33 times, one function with sym.mjs 30.2 times, passing test output 27.9 times, test lint and build output 5.8 times, large file outline 5.1 times." src="docs/assets/tokens-light.svg" width="100%">
  </picture>
</p>

| Check (run it yourself) | Result |
|---|---|
| `node scripts/run-tests.mjs` | 117 of 118 pass; the one left needs a browser |
| `node scripts/redteam.mjs` | 62 of 62 attacks held |
| `node kit/probe.mjs --selftest` | 1,147 detectors, each proven on a bad and a good example |
| Routing benchmark, 78 tasks in 4 languages | right domain in the top 3 for 78 of 78, first for 75 |
| All detectors on 1,143 real Python files | 71 leads, none stalled; v9.0 gave 96 with fewer detectors |

Commands run from `skills/cx/`. Full report: [VALIDATION.md](skills/cx/VALIDATION.md).

## 100 expert domains

Each domain is one file Claude reads only when the task needs it (16 KB at most), with deeper files for the hard parts. A neighbour domain is read by section only, so knowledge stays cheap.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/domains-dark.svg">
    <img alt="The 100 domains in ten families: web and UI, backend and data, security and trust, quality, cloud and ops, AI and ML, apps and tools, hardware, media and games, systems and more." src="docs/assets/domains-light.svg" width="100%">
  </picture>
</p>

Every module has the same shape: what to inspect first, defaults with verified versions, numbered rules and expert moves, patterns, a failure catalog, security, performance, how to verify, a review checklist and its sources.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/growth-dark.svg">
    <img alt="Growth by version: domains 27, 38, 50, 100, 100; detectors none, none, 428, 1,053, 1,147." src="docs/assets/growth-light.svg" width="100%">
  </picture>
</p>

## Commands

| Command | What it does |
|---|---|
| `/cx` | the skill itself: picks the workflow for your request |
| `/cx:status` | features, last verdicts, git state and the next step |
| `/cx:verify` | re-proves the project: gate, every verified feature, smoke |
| `/cx:route <task>` | which domain playbooks fit a task |
| `/cx:probe` | known traps already in the code, as `file:line` leads |
| `/cx:mutate` | are the tests strong enough for the lines you changed? |
| `/cx:doctor` | which checks can run on this machine |
| `/cx:pr` | a pull-request body from the collected evidence |

## FAQ

**Does it work in Claude Code on the web and on the phone?** Yes. Upload the release zip as a plugin; the hooks and tools run in the cloud session. Checks that need a missing browser report NOT_RUN instead of pretending.

**Will it slow Claude down?** The skill file is about 5k tokens, domain knowledge loads only for the task at hand, and picking the right playbooks takes about a tenth of a second.

**Can I trust the domain content?** Each fact was checked against official pages in December 2026; what could not be confirmed is labelled in place or removed. Sources and licences are in [CREDITS.md](skills/cx/CREDITS.md).

**Is it free?** Yes, MIT licensed.

## Contributing

Issues and pull requests are welcome. Run `node scripts/run-tests.mjs` and `node scripts/validate-skill.mjs` from `skills/cx/` before you open one.

If Claude X saved you a broken release or a wasted afternoon, a ⭐ helps other people find it.

<sub>Claude X is an independent project, not made or endorsed by Anthropic. Claude and Claude Code are trademarks of Anthropic.</sub>
