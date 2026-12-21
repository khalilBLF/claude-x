# Command-line tools

> Load when: building or changing a CLI that other people or scripts run: `bin` in `package.json`, `[project.scripts]`, Cargo `[[bin]]`, Go `cmd/` with cobra, imports of argparse/typer/click/commander/yargs/citty/clap; work on `--help`, flags, exit codes, `--json`, config files, completion, packaging. Skip when: a one-off internal script (use `../scripting-automation/MODULE.md`). Pairs with: `../scripting-automation/MODULE.md`, `../testing/MODULE.md`, `../security/MODULE.md`, `../systems-programming/MODULE.md`. Verified: 2026-12-21.

## Inspect first
1. Language, parser library and versions: `package.json`, `pyproject.toml`, `Cargo.toml`, `go.mod`; `node "${CLAUDE_SKILL_DIR}/kit/stack.mjs"`.
2. Entry point wiring: `"bin"` (+ shebang, `"type"`), `[project.scripts]`, `[[bin]]`, goreleaser/dist config.
3. The current contract: run `tool --help`, `tool --version`, a failing command (`echo $?`), and any `--json` output. Scripts in the wild depend on these: changes are breaking.
4. Config sources: file paths, env-var prefix, precedence actually implemented.
5. Tests: subprocess/snapshot tests for help, errors, exit codes?
6. Target platforms: Windows (`cmd`, PowerShell), macOS, Linux, CI (no TTY).

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Python parser | Typer 0.29 (type hints on Click 8.5) | argparse for zero-dependency tools (3.14 colored help; 3.15 `suggest_on_error` on by default); Click for plugin-heavy trees |
| Node parser | commander 15 | `node:util` `parseArgs` for tiny zero-dep tools; yargs 18 where it already exists; citty in UnJS stacks |
| Go parser | cobra (+ pflag) | stdlib `flag` for single-command tools |
| Rust parser | clap 4 (derive API) | `lexopt`/`argh` when binary size or compile time matter |
| Runtime floor | Node 26 LTS (also 24, 22 maintained); Python 3.12+ (3.15 released 2026-10-09) | Match the users' environment |
| Human output | Plain text, tables only on TTY | none |
| Machine output | `--json` (one document) or NDJSON for streams; `--plain` for line-oriented text | none |
| Config precedence | flags > env vars > project config > user config (`$XDG_CONFIG_HOME/tool`, `%APPDATA%\tool`) > system | none |
| Python install | `uv tool install <pkg>` / `pipx install <pkg>` | `uvx <pkg>` for one-off runs |
| Rust/Go binaries | GitHub Releases with checksums per OS/arch (goreleaser; cargo-dist/`cargo install`) | Homebrew tap, Scoop/winget for Windows users |
| Node install | `npm i -g` / `npx` via `"bin"` | Single binary: `node --build-sea` (Node 25.5+), `bun build --compile`, `deno compile` (`distribution-and-updates.md`) |
| CLI tests | Run the real binary as a subprocess + snapshot help/error output | Unit-test pure functions separately |

## Rules
1. stdout carries the result only. Logs, progress, warnings, prompts and errors go to stderr, so `tool | jq` and `> file` stay clean.
2. Exit 0 only on success. Usage errors exit 2 (argparse/clap convention), other failures non-zero with documented codes, Ctrl-C exits 130.
3. `-h`/`--help` and `--version` always work: instant, offline, no config file required, ignoring other args.
4. `--json` output is a stable, documented schema: no color, no banners, no log lines mixed in; adding fields is fine, renaming/removing is a breaking change.
5. Color/animation only when the target stream is a TTY, `NO_COLOR` is unset or empty, and `TERM` is not `dumb`; offer `--no-color`. Check stdout and stderr separately.
6. Never block on a prompt when stdin is not a TTY, in CI, or with `--no-input`: fail with a message naming the flag to pass. Every prompted value has a flag.
7. Destructive commands confirm interactively and require `--yes`/`--force` otherwise; offer `--dry-run`.
8. Secrets never via flag values (leak into `ps` and shell history): read from stdin, a file (`--token-file`), or the OS keychain.
9. Errors say what failed, why, and the next step, in one or two lines; stack traces only with `--verbose`/`--debug`.
10. Ctrl-C: stop promptly, bounded cleanup, second Ctrl-C forces exit.
11. Flags and outputs are an API: deprecate with a warning for at least one release before removing; keep `--help` and docs generated from the parser.
12. No network, telemetry or update checks on the hot path; any telemetry is opt-in or clearly disclosed with an off switch.
13. Long operations print something within ~100 ms and show progress on stderr (TTY only).
14. Handle closed pipes: `tool | head` must exit quietly, not with a traceback/panic.

**Expert moves:**
- Treat `--help` text, flags, exit codes and `--json` fields as a public API: snapshot-test them and change them only with a deprecation release.
- Startup budget: `tool --help` under ~100 ms for compiled tools and a few hundred ms for Node/Python, measured with `hyperfine`; lazy-import per subcommand (Python 3.15: module-level `lazy import x`; `lazy` inside a function is a `SyntaxError`).
- Node stdout to a pipe is asynchronous on POSIX (sync on Windows): `process.exit()` after a big write truncates `tool | jq`; set `process.exitCode`.
- `tool login`: loopback redirect to `127.0.0.1` + PKCE on desktops, device flow (RFC 8628) over SSH, `TOOL_TOKEN` in CI; tokens in the OS keychain, never in the config file (`config-auth-and-state.md`).
- Project config from a cloned repo is untrusted: no commands, endpoints or tokens from it without a trust step.
- Decide color, prompts and progress per stream (`isatty` on stdout and stderr separately), and honour `NO_COLOR`, `TERM=dumb`, `CI`.
- One central error handler maps error types to documented exit codes; no `exit()` scattered in libraries (Go `log.Fatal`, Node `process.exit`).
- Destructive verbs get `--dry-run` that prints the exact plan and `--yes` for scripts; confirmations name the target ("delete 14 files in ./build").
- Ship through the user's package manager and never self-update a package-managed install; publish checksums and provenance for every binary.
- `--version --json` (or `tool version --json`) carries commit, build date and target so bug reports identify the build.

## Patterns
Python (Typer):
```python
import typer
app = typer.Typer(no_args_is_help=True)

@app.command()
def sync(src: str, dry_run: bool = typer.Option(False, "--dry-run"),
         json_out: bool = typer.Option(False, "--json")):
    """Sync SRC to the server."""
    ...
    raise typer.Exit(code=0)

if __name__ == "__main__":
    app()
```
Register with `[project.scripts] tool = "tool.cli:app"`. Import heavy modules inside commands, not at top level (startup time).

Rust (clap derive):
```rust
#[derive(clap::Parser)]
#[command(version, about)]
struct Cli {
    #[arg(long)] json: bool,
    #[arg(short = 'n', long)] dry_run: bool,
    #[command(subcommand)] cmd: Cmd,
}
```
`main` returns `ExitCode` (or `anyhow::Result`), not `process::exit` scattered through code. Write to a locked `stdout` and treat `BrokenPipe` as a normal exit; `println!` panics on a closed pipe.

Node:
```js
#!/usr/bin/env node
import { Command } from 'commander';
const program = new Command('tool').version(pkg.version);
program.command('sync <src>').option('-n, --dry-run').option('--json')
  .action(async (src, opts) => { /* ... */ });
await program.parseAsync();
```
Set `process.exitCode = 1` and return instead of `process.exit(1)`: `process.exit` can cut off buffered stdout when piped. Zero-dep alternative: `parseArgs({ options, allowPositionals: true, strict: true })` from `node:util`.

Go (cobra): use `RunE` and return errors; set `SilenceUsage: true` so runtime errors do not print the whole usage; map error types to exit codes in `main`.

Color decision (any language):
```text
use_color(stream) = !flag_no_color && env.NO_COLOR in (unset, "")
                    && env.TERM != "dumb" && stream.isatty()
```
FORCE_COLOR-style overrides are optional; when supported, `--no-color` and `NO_COLOR` still win.

`--json` envelope for commands that may partly fail:
```json
{"version": 1, "ok": false, "data": [], "errors": [{"code": "E_AUTH", "message": "token expired"}]}
```
Exit code still non-zero when `ok` is false.

Exit codes: 0 success; 1 general failure; 2 usage error; 3+ documented domain codes (e.g. 3 = not found, 4 = conflict); 130 interrupted. Keep them stable.

Completion: ship a `tool completion <bash|zsh|fish|powershell>` subcommand (cobra built-in, `clap_complete`, Typer `--install-completion`); generate at build or runtime, never hand-maintain.

Help text quality: one-line summary, usage line, 2-3 real examples first, flags grouped, defaults shown, link to docs. No-arg invocation of a multi-command tool shows concise help, not an error dump.

Windows: no `/tmp` or `~` string literals (use temp-dir and home APIs); accept both `\` and `/`; set UTF-8 output so Arabic and other non-ASCII text survives (`chcp 65001`, or the runtime's console encoding API); npm generates `.cmd`/`.ps1` shims, so the shebang matters only on Unix. Arabic in terminals: RTL rendering is unreliable, so never pad table columns by character count; use a display-width library and keep `--json` raw UTF-8.

## Failure catalog
| Symptom | Likely cause | Fix |
|---|---|---|
| `tool --json \| jq` fails to parse | Logs/progress/warnings on stdout | Move all non-result output to stderr |
| Escape codes in files or CI logs | No TTY/`NO_COLOR` check | Rule 5 decision per stream |
| CI job hangs forever | Prompt waiting on stdin | TTY check, `--no-input`, fail with flag hint |
| Output truncated when piped (Node) | `process.exit()` before stdout flushed | `process.exitCode` and return |
| `BrokenPipeError` traceback / Rust panic on `tool \| head` | Closed pipe not handled | Catch BrokenPipe, exit quietly (Python: also redirect stdout to devnull before exit) |
| Exit 0 although it failed | Exception caught and printed, never re-raised | Central error handler maps to non-zero codes |
| Global install: "command not found" / "permission denied" | Missing `"bin"`, shebang, executable bit, or wrong `"type"` for ESM | Fix `package.json`; test via `npm pack` + install of the tarball |
| Python entry point `ImportError` after install | Module not packaged or wrong path in `[project.scripts]` | Build wheel and install it in a clean venv |
| `tool --help` takes seconds | Heavy imports at startup | Lazy imports; measure with `python -X importtime` / `hyperfine` |
| Garbled Arabic on Windows console | Code page not UTF-8 | Set console output encoding to UTF-8 |
| Docs and `--help` disagree | Hand-written docs | Generate docs from the parser; snapshot `--help` |
| Flag rename broke users' scripts | No deprecation path | Keep old flag as hidden alias with warning |

## Security
General: `../security/MODULE.md`.
- Secrets: stdin/file/keychain only; never print tokens in errors or `--verbose`; redact in debug dumps.
- Shelling out: argument arrays, `--` before user-supplied paths, no shell string building.
- File writes: resolve and check output paths (no writing outside the intended dir via `../`), refuse to overwrite without `--force`.
- Self-update: download over HTTPS, verify checksum/signature before replacing the binary.
- Releases: publish checksums and signatures; npm `--provenance` and PyPI trusted publishing from CI; no `postinstall` binary downloads (use per-platform optional dependencies).
- Config files may hold credentials: create them with user-only permissions.

## Performance
Startup is the metric users feel. Measure: `hyperfine 'tool --help' 'tool --version'`; `python -X importtime -c "import tool.cli"`; `node --cpu-prof`.
- Lazy-load heavy dependencies per subcommand; no network or disk scans before parsing args.
- Stream large outputs instead of building them in memory; flush per line for NDJSON.
- Cache expensive lookups in the user cache dir with explicit invalidation.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Help and version | `tool --help`, `tool --version` (exit 0, fast) | PASS/FAIL |
| Usage error | `tool --bogus; echo $?` -> 2 and message on stderr | PASS/FAIL |
| Pipe-clean output | `tool cmd --json 2>/dev/null \| jq .` and `tool cmd \| head -1` | PASS/FAIL |
| No TTY / no color | `NO_COLOR=1 tool cmd \| cat -v` shows no escapes; `tool cmd < /dev/null` never hangs | PASS/FAIL |
| Snapshot tests | `pytest` (CliRunner + snapshots), `cargo insta test`/`trycmd`, vitest + execa, Go `testscript` | PASS/FAIL; none -> `NOT_RUN(empty)` |
| Install from artifact | `uv tool install dist/*.whl`, `npm pack` + `npm i -g ./*.tgz`, `cargo install --path .` in a clean env | PASS/FAIL |
| Windows/macOS | CI matrix | PASS/FAIL, else `NOT_RUN(unavailable)` in a Linux sandbox |
- `kit/gate.mjs` runs the project's own tests; add CLI smoke lines (help, usage error, `--json | jq`) to `.ultron/config.json` `gate.commands`.

## Review checklist
- [ ] Result on stdout only; everything else on stderr.
- [ ] Exit codes correct for success, usage error, failure, Ctrl-C.
- [ ] `--help` has examples and matches behaviour; `--version` works offline.
- [ ] `--json` schema unchanged or versioned; no color/log noise in it.
- [ ] Color/progress gated on TTY, `NO_COLOR`, `TERM=dumb`, `--no-color`.
- [ ] No prompt without TTY; flag equivalents exist; `--no-input` honoured.
- [ ] Destructive actions confirm or need `--yes`; `--dry-run` available.
- [ ] Secrets not accepted as flag values; not logged.
- [ ] Config precedence flags > env > project > user > system, documented.
- [ ] Broken pipe and Ctrl-C handled cleanly.
- [ ] Removed/renamed flags go through deprecation.
- [ ] Startup time not regressed (`hyperfine`).
- [ ] Packaging tested by installing the built artifact.

## Go deeper
- `terminal-and-process-io.md`: open for buffering when piped, closed pipes, exit status and signal semantics, Ctrl-C and process groups, PID 1 in Docker, child-process deadlocks, Windows .cmd spawning, display width, encoding.
- `distribution-and-updates.md`: open for single binaries (Node SEA, Bun, Deno, PyInstaller), GoReleaser/dist, Homebrew/winget/Scoop, npm platform-binary wrappers, checksums and provenance, macOS notarization and Windows signing for CLIs, self-update rules, completions and man pages.
- `config-auth-and-state.md`: open for config/data/cache/state dirs per OS, `config list --show-origin`, untrusted project config, `tool login` (loopback + PKCE, device flow numbers), keychain storage and 0600 fallback, profiles, atomic writes and locks for concurrent runs.
- Sibling domains: `tui-apps` (full-screen terminal UIs), `scripting-automation` (glue scripts, scheduling), `package-publishing` (npm/PyPI/crates releases), `supply-chain-security`, `testing`, `security`.

## Sources
- Command Line Interface Guidelines (clig.dev), CC-BY-SA 4.0, ideas only (no wording copied): https://clig.dev/ , license: https://github.com/cli-guidelines/cli-guidelines
- NO_COLOR convention: https://no-color.org/
- Python 3.14 and 3.15 "What's new" (argparse color, `suggest_on_error` default, lazy imports, UTF-8 mode): https://docs.python.org/3/whatsnew/3.14.html , https://docs.python.org/3/whatsnew/3.15.html
- Node.js releases (LTS lines; dist index checked 2026-12-21: 26.15.1 Lithium, 24.24.0, 22.24.0): https://nodejs.org/en/about/previous-releases
- Node.js `util.parseArgs`: https://nodejs.org/api/util.html#utilparseargsconfig
- clap documentation: https://docs.rs/clap/latest/clap/
- Cobra: https://github.com/spf13/cobra
- Typer docs: https://typer.tiangolo.com/
- uv tools guide: https://docs.astral.sh/uv/guides/tools/
- Node.js single executable applications (`--build-sea`, v26): https://nodejs.org/download/release/v26.14.0/docs/api/single-executable-applications.html
- POSIX Utility Syntax Guidelines: https://pubs.opengroup.org/onlinepubs/9799919799/basedefs/V1_chap12.html
