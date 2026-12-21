# Scripting and automation

> Load when: writing or fixing scripts and scheduled jobs: `*.sh`, `*.bash`, `*.ps1`/`*.psm1`, `scripts/`, Python files with `# /// script`, zx/execa `.mjs` scripts, `run:` steps in CI, cron/systemd timers/Task Scheduler, file/backup/deploy/API automation. Skip when: building a distributable CLI product (use `../cli-tools/MODULE.md`), full CI/CD design (domain `ci-cd-release`), n8n/Temporal/Zapier flows (`workflow-automation`), crawlers (`web-scraping`). Pairs with: `../cli-tools/MODULE.md`, `../devops-cloud/MODULE.md`, `../security/MODULE.md`, `../testing/MODULE.md`. Verified: 2026-12-21.

## Inspect first
1. Interpreter and version on every machine it runs on: shebang line, `bash --version` (macOS ships bash 3.2), `sh` target (dash on Debian/Ubuntu, BusyBox ash on Alpine), `pwsh -v` / `$PSVersionTable`, `python3 -V`, `uv --version`, `node -v`; `node "${CLAUDE_SKILL_DIR}/kit/stack.mjs"`.
2. Where and how it runs: developer Windows box, Linux CI, container, cron/systemd/Task Scheduler, as which user, with which cwd and PATH.
3. What it mutates: files deleted/overwritten, remote APIs called, money/messages sent. Destructive scripts get dry-run and confirmation.
4. Existing lint/test setup: `.shellcheckrc`, `PSScriptAnalyzerSettings.psd1`, `bats` tests, Pester tests, pre-commit hooks.
5. Line endings and encoding: `.gitattributes`, `file script.sh` (CRLF?), BOM on `.ps1` files with non-ASCII (Arabic) text.
6. Existing schedules: `crontab -l`, `systemctl list-timers`, `Get-ScheduledTask`, CI `schedule:` triggers.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Small glue (< ~50 lines, mostly calling tools) | Bash with `#!/usr/bin/env bash` and strict mode | POSIX `sh` for Alpine/BusyBox/initramfs |
| Logic, JSON, HTTP, Windows+Linux | Python script with PEP 723 inline metadata, run by `uv run --script` (uv 0.14, 2026-12-17: system CA store by default on macOS/Windows, so corporate TLS proxies work) | Node with zx/execa in JS repos |
| Windows automation | PowerShell 7.6 LTS (7.6.6; the only supported 7.x since 7.4/7.5 ended 2026-11-10) | Windows PowerShell 5.1 only for modules that need it |
| Shell lint | ShellCheck 0.12.0 (2026-12-02) + shfmt 3.15 `-i 2 -d` | none |
| PowerShell lint/tests | PSScriptAnalyzer + Pester 5 | none |
| Shell tests | bats-core | Python/pytest wrapper for complex flows |
| Linux schedule | systemd timer (logs in journal, `Persistent=`, no overlap) | cron where no systemd |
| Windows schedule | Task Scheduler running `pwsh -NoProfile -NonInteractive -File` | none |
| Repo tasks | CI scheduled workflow | local timers for machine-specific jobs |
| Style | Google Shell Style Guide (CC-BY 3.0) | the repo's existing style |

Bash beyond ~100 lines, with arrays of records, JSON, or math: rewrite in Python. The owner works on Windows: every script that must run on his machine is PowerShell 7 or Python, not Bash (WSL aside).

## Rules
1. Bash starts with `set -euo pipefail` and a cleanup `trap`; know where `-e` does not fire (Patterns) instead of trusting it.
2. Quote every expansion (`"$var"`, `"${arr[@]}"`). Build commands as arrays, never as strings; no `eval`, no PowerShell `Invoke-Expression` on input.
3. Lint clean: ShellCheck/PSScriptAnalyzer/ruff with zero findings; a suppression is per line, with the code and a reason.
4. Idempotent: a second run changes nothing (`mkdir -p`, `ln -sfn`, check-then-create, upserts, "already done" detection).
5. Destructive actions support `--dry-run`/`-WhatIf`, ask before acting unless `--yes`/`-Confirm:$false`, and guard paths: `rm -rf -- "${dir:?}/"`, never on an empty or root path.
6. Temp files from `mktemp`/`New-TemporaryFile`, removed in a trap/`finally`; final files written to a temp in the same directory then renamed (atomic).
7. Data to stdout, logs/progress/errors to stderr; non-zero exit on any failure; distinct codes for distinct failures.
8. Never parse `ls`; iterate globs or `find -print0` with `while IFS= read -r -d '' f`.
9. Every network call has a timeout and bounded retries (`curl --fail --show-error --silent --max-time 30 --retry 3`); without `--fail`, curl exits 0 on HTTP 404/500.
10. Secrets come from env or a secret store, never as command-line args (visible in `ps`/history) and never inside `set -x` tracing.
11. Prevent overlapping runs of scheduled jobs (`flock -n`, systemd default, Task Scheduler "do not start a new instance").
12. Text files: LF for shell, UTF-8; `.ps1` with non-ASCII text saved as UTF-8 with BOM when Windows PowerShell 5.1 might run it.
13. Pin versions of tools a script downloads; never `curl | sh` an unpinned, unverified installer in automation.
14. Python scripts declare `requires-python` and dependencies inline; lock with `uv lock --script` when reproducibility matters.

**Expert moves:**
- `set -Eeuo pipefail` plus an ERR trap printing file:line:command; know the `-e` holes instead of trusting it.
- Every destructive script has a dry-run that prints the exact plan, and a second run that changes nothing.
- Bounded parallelism (`wait -n` pool or `xargs -0 -P`) that collects failures; never fire-and-forget `&`.
- `flock -n` single-instance guard on every scheduled job, plus a heartbeat so a silent stop alerts within one period.
- JSON only through `jq --arg`, never string splicing; `LC_ALL=C.UTF-8`, not `C`, when Arabic text is processed.
- Test the target interpreter: bash 3.2 on macOS, dash for `sh`, BusyBox in Alpine, PowerShell 5.1 vs 7.
- Past ~100 lines, real data structures or Windows: rewrite in Python with PEP 723 + `uv run`.

## Patterns
Bash skeleton:
```bash
#!/usr/bin/env bash
set -euo pipefail
shopt -s inherit_errexit nullglob   # bash >= 4.4
log() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*" >&2; }
tmp=$(mktemp -d); trap 'rm -rf -- "$tmp"' EXIT
DRY_RUN=${DRY_RUN:-0}
run() { if [[ $DRY_RUN == 1 ]]; then log "dry-run: $*"; else "$@"; fi; }
main() {
  local src=${1:?usage: $0 SRC}
  run rsync -a -- "$src/" "$tmp/"
}
main "$@"
```
Strict-mode holes (each has bitten real pipelines):
- `-e` is ignored inside `if`, `while`, `&&`/`||` lists and in functions called from those contexts.
- `local x=$(cmd)` hides `cmd`'s failure (exit status is `local`'s): declare, then assign on the next line.
- `((i++))` returns status 1 when `i` was 0, which kills the script under `-e`: use `i=$((i + 1))`.
- `grep` exits 1 on no match; under `pipefail` a pipeline with no matches fails: add `|| true` deliberately where empty is fine.
- `cmd | head -n1` and `cmd | grep -q x` can kill `cmd` with SIGPIPE (exit 141) under `pipefail`, so the pipeline "fails" although grep matched (ShellCheck SC2337): `cmd | grep x >/dev/null`.
- `set -u` breaks on unset optional vars: use `${VAR:-}`; empty arrays expand safely only on bash >= 4.4.
Safe file iteration:
```bash
find "$dir" -type f -name '*.log' -mtime +7 -print0 |
  while IFS= read -r -d '' f; do run rm -f -- "$f"; done
```
Python script with inline metadata (PEP 723):
```python
#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.12"
# dependencies = ["httpx>=0.27,<1"]
# ///
```
`uv add --script x.py 'pkg'` edits the block; `uv lock --script x.py` writes `x.py.lock`; `[tool.uv] exclude-newer = "<RFC3339 date>"` freezes resolution in time. `dependencies` must exist even if empty. Use `pathlib`, `subprocess.run([...], check=True, timeout=...)`, `argparse`, `logging` to stderr.

Node scripts: zx template literals escape interpolated values (`` await $`git log ${ref}` ``); execa takes argument arrays. Never `child_process.exec` with interpolated user input.

GitHub Actions `run:` steps: without an explicit `shell:`, Linux steps run `bash -e {0}` (no `pipefail`); `shell: bash` gives `bash --noprofile --norc -eo pipefail {0}`. Set `shell: bash` (or `defaults.run.shell`) for pipelines; use `pwsh` steps on Windows runners.

systemd timer (prefer over cron):
```ini
# backup.timer
[Timer]
OnCalendar=*-*-* 02:30:00
Persistent=true
RandomizedDelaySec=300
[Install]
WantedBy=timers.target
```
Paired `backup.service` with `Type=oneshot`, absolute `ExecStart`, `User=`, and hardening (`ProtectSystem=strict`, `ReadWritePaths=`). Check with `systemd-analyze calendar '*-*-* 02:30:00'` and `systemd-analyze verify backup.service`.

cron reality: minimal `PATH`, no TTY, cwd = home, `%` is special in crontab lines, server timezone (often UTC; Algeria is UTC+1, no DST), output mailed or lost: redirect to a log and set `PATH`/`SHELL` at the top.

Retry with backoff (any language): attempts 1..N, sleep `base * 2^n + jitter`, retry only on timeouts/5xx/429 (honour `Retry-After`), never on 4xx, and only for idempotent operations or with an idempotency key.

API/browser automation: prefer official APIs with scoped tokens; Playwright for browser-only flows, with explicit waits and screenshots on failure; respect rate limits and terms; store cursors/checkpoints so a crash resumes instead of repeating side effects.

## Failure catalog
| Symptom | Likely cause | Fix |
|---|---|---|
| `$'\r': command not found`, `bad interpreter: /bin/bash^M` | CRLF line endings | `.gitattributes` `*.sh text eol=lf`; `dos2unix` |
| Works in terminal, fails in cron/systemd | PATH, env vars, cwd, no TTY, other user | Absolute paths, explicit env, `cd "$(dirname "$0")"` |
| Script continued after a failed command | `-e` suppressed (condition, `local` masking, `||` list) | Explicit `|| exit 1`; split `local` and assignment |
| Script exits silently at a counter | `((i++))` at 0 under `-e` | `i=$((i+1))` |
| Exit code 141 | SIGPIPE under `pipefail` | Avoid early-closing readers or handle 141 |
| Breaks on filenames with spaces/newlines/leading `-` | Unquoted expansion, `$(ls)`, missing `--` | Quote, `find -print0`, `--` before paths |
| `declare -A`/`mapfile`/`${v,,}` fail on macOS | bash 3.2 | Require bash >= 4 (`brew` bash) or use Python |
| `sed -i`, `date -d`, `readlink -f` differ on macOS | BSD vs GNU tools | Python, or detect and branch, or `gsed`/`gdate` |
| PowerShell carries on after `git`/`npm` fails | Native exit codes ignored by default | `$PSNativeCommandUseErrorActionPreference = $true` + `$ErrorActionPreference = 'Stop'` (PS 7.4+) |
| Arabic text garbled from a `.ps1` | Windows PowerShell 5.1 reads BOM-less files as the ANSI code page | Save UTF-8 with BOM, or run under `pwsh` 7 |
| "running scripts is disabled on this system" | Execution policy | User's choice: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`, or `-ExecutionPolicy Bypass` for one run |
| `uv run x.py` ignores declared deps | Block malformed (`# /// script` ... `# ///`) or missing `dependencies` | Fix block; `uv add --script` writes it correctly |
| Sandbox has no `pwsh`, no Windows, no systemd as PID 1 | Cloud container | PowerShell/Task Scheduler/timer runs `NOT_RUN(unavailable)`; lint + unit tests instead |

## Security
General: `../security/MODULE.md`.
- Command injection: arrays not strings; no `eval`/`Invoke-Expression`/`shell=True` with external data; `--` before user-supplied paths.
- Untrusted downloads: pinned versions with checksum (`sha256sum -c`), never `curl | sh` in CI or as root.
- Secrets: env or secret manager; `set +x` around them; mask in CI logs; files `chmod 600`; never echo tokens.
- Privilege: run as a dedicated user; `sudo` only for the single command that needs it; absolute paths in privileged scripts (PATH hijack).
- Temp files: `mktemp` only (predictable `/tmp/name` races); restrictive `umask 077` for secret material.
- Deletion: canonicalize and check the target is inside the expected root before `rm -rf`.

## Performance
Not a primary concern. When it matters: measure with `hyperfine`, `time`, or `Measure-Command`.
- Spawning processes per line is the usual cost: one `awk`/`jq`/Python pass instead of a loop of `grep | cut`.
- Parallelize independent work with `xargs -0 -P "$(nproc)"`, GNU parallel, or `ForEach-Object -Parallel` (PS 7).
- Stream large files; do not read whole logs into variables.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Shell syntax/lint | `bash -n x.sh && shellcheck -x x.sh && shfmt -d .` | PASS/FAIL; tool missing -> `NOT_RUN(unavailable)` |
| Shell behaviour | `bats test/` | PASS/FAIL; none -> `NOT_RUN(empty)` |
| PowerShell | `pwsh -c "Invoke-ScriptAnalyzer -Path . -Recurse -Severity Warning,Error; Invoke-Pester -CI"` | PASS/FAIL; no pwsh -> `NOT_RUN(unavailable)` |
| Python script | `ruff check x.py && uv run --script x.py --help` | PASS/FAIL |
| Dry run | `DRY_RUN=1 ./x.sh ...` / `-WhatIf` in a temp dir; read the plan | PASS when the plan matches intent |
| Idempotency | run twice on a scratch copy; second run reports no changes | PASS/FAIL |
| Schedules | `systemd-analyze calendar ...`, `systemd-analyze verify unit`; cron expression checked | PASS/FAIL |
- Run noisy commands through `node kit/q.mjs -- <cmd>`. Add lint/test commands to `.ultron/config.json` `gate.commands` so `kit/gate.mjs` runs them.
- Never test a destructive script against real data; use a scratch directory or `--dry-run` and say which.

## Review checklist
- [ ] Shebang and interpreter version fit every target machine (bash 3.2 on macOS, dash, PS 5.1 vs 7).
- [ ] Strict mode present; failure paths checked despite `-e` holes.
- [ ] All expansions quoted; commands built as arrays; no `eval`.
- [ ] Linter clean, suppressions justified per line.
- [ ] Dry-run and confirmation on destructive steps; path guards on deletes.
- [ ] Idempotent; safe to rerun after a crash midway.
- [ ] Temp files cleaned in trap/finally; atomic writes.
- [ ] Timeouts and bounded retries on network calls; `curl --fail`.
- [ ] No secrets in args, logs or tracing.
- [ ] Scheduled job: no overlap, absolute paths, logs kept, timezone stated.
- [ ] LF/UTF-8 rules in `.gitattributes`; BOM where PS 5.1 reads Arabic text.

## Go deeper
- `powershell.md`: open for any PowerShell or Windows automation (7.6 vs 5.1 differences, error handling, native commands, encoding, `-WhatIf`, Pester, Task Scheduler).
- `shell-mastery.md`: open for non-trivial bash: version map (4.x-5.3), option parsing, ERR traps with line numbers, tracing without leaking secrets, arrays and expansion, bounded parallel jobs, locking and atomic writes, jq/yq, GNU vs BSD portability, bats tests.
- `api-browser-automation.md`: open for API sync/export jobs (timeouts, retries, rate limits, pagination checkpoints), one-off Playwright automation, cloud cron schedules and silent-stop alerts.
- Sibling domains: `workflow-automation` (n8n, Temporal, Zapier/Make, Apps Script), `web-scraping` (crawlers), `cli-tools` (distributable CLIs), `ci-cd-release` (pipelines), `linux-servers-networking` (systemd, servers), `security`.

## Sources
- ShellCheck wiki and changelog (v0.12.0, 2026-12-02): https://www.shellcheck.net/wiki/ , https://github.com/koalaman/shellcheck/blob/master/CHANGELOG.md
- uv changelog (0.14.0, 2026-12-17): https://github.com/astral-sh/uv/blob/main/CHANGELOG.md
- Google Shell Style Guide, CC-BY 3.0 (ideas adapted): https://google.github.io/styleguide/shellguide.html
- Bash reference manual: https://www.gnu.org/software/bash/manual/bash.html ; bash 5.3 release (2025-07): https://lists.gnu.org/archive/html/bug-bash/2025-07/msg00005.html
- PowerShell 7.6 GA announcement (2026-03-18): https://devblogs.microsoft.com/powershell/announcing-powershell-7-6/
- PowerShell support lifecycle: https://learn.microsoft.com/en-us/powershell/scripting/install/powershell-support-lifecycle
- PEP 723 inline script metadata: https://peps.python.org/pep-0723/
- uv scripts guide: https://docs.astral.sh/uv/guides/scripts/
- uv releases: https://github.com/astral-sh/uv/releases
- systemd.timer manual: https://www.freedesktop.org/software/systemd/man/latest/systemd.timer.html
