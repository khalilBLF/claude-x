# Claude Code Max 10.1.0 — Validation Report

**Environment:** Node.js 22.24.0, git 2.43, Python 3, Claude Code CLI, Linux x86_64 cloud sandbox behind an HTTPS policy proxy. Chromium for Playwright could not be downloaded here, so every real-browser check is NOT_RUN(unavailable), not passed.

## Executed checks (final package, 2026-12-21)

10.1.0 (rename to `ccm`, Claude Opus/Sonnet 5.6 content): every check below was re-run on 2026-12-21 after the change; the real-code scan row is from 10.0.

| Check | Result | Evidence / boundary |
|---|---:|---|
| Anthropic skill-creator `quick_validate.py` | PASS | "Skill is valid!" on the folder named `ccm`. |
| `node scripts/validate-skill.mjs` | PASS | 100 domain modules, 374 deeper files, 1,148 probes self-tested; description and body within limits (~5.0k tokens); every reference resolves; checksums verified. |
| `node scripts/run-tests.mjs` | PASS 117/118, 1 NOT_RUN | The skipped test needs a browser. Includes regression tests for every kit bug fixed in 10.0. |
| `node scripts/selftest.mjs` | PASS 103/103, browser group NOT_RUN | Harness core, gate, hooks, map, flow, features, preflight, smoke, install. |
| `node scripts/redteam.mjs` | 62/62 HELD | The guards stayed strict after their false alarms were removed. |
| `node kit/probe.mjs --selftest` | PASS | 100 domains, 1,148 probes, each proven on a bad and a good example and timed against a stress text. |
| `node scripts/token-bench.mjs` | PASS | Output squeezing 5.8x with nothing lost; routing benchmark 78/78 in the top 3, 75/78 first; knowledge read before work 26,296 characters per task. |
| `node design/scripts/ud-validate.mjs` + design tests | PASS | Design tests 21/21. |
| `claude plugin validate` on the built plugin | PASS | `build-plugin.mjs --owner Khalil` → `ccm-plugin/`, version 10.1.0. |
| Probes on real code | PASS | Each domain was scanned on 4-10 cloned open-source repositories and every false-positive pattern found was fixed. All 1,147 probes over 1,143 Python files of the system packages: 71 leads (9.0: 96 leads from 1,053 probes), 11.6 s, no detector stopped. |

## Measured against 9.0.0

| | 9.0.0 | 10.0.0 |
|---|---:|---:|
| Domains | 100 | 100 (no new domains, by design) |
| Deeper expert files | 359 | 374 |
| Probes | 1,053 | 1,147 |
| Routing: right domain first (78-task benchmark) | 73/78 | 75/78 |
| Knowledge read before work, per task | 26,484 chars | 26,296 chars |
| Leads on 1,143 real Python files | 96 | 71 |
| Tests passing | 101 | 117 |
| Redteam | 62/62 | 62/62 |

## Not verified here
- Real-browser flows, smoke `--browser`, `ud-check` screenshots: NOT_RUN(unavailable), the browser download is blocked in this sandbox. The design scripts' browser code was reviewed and syntax-checked only.
- Facts the domain passes could not confirm on an official page are labelled in place ("rule of thumb", "verify per launch", draft standards) or were removed.
- Live-session behaviour: `evals/` holds the `claude plugin eval` suite, which needs a logged-in CLI.
