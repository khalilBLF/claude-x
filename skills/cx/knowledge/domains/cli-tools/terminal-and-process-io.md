# Terminals, pipes, signals and child processes

> Read when: output appears late or truncated when piped, Ctrl-C leaves orphans or garbage, a CLI hangs running a subprocess, exit codes look wrong, progress bars break logs, columns misalign (Arabic, emoji, CJK), Windows console or `.cmd` spawning fails, a tool runs as PID 1 in Docker.

The CLI's contract with the shell is bytes, file descriptors, signals and an 8-bit exit status. Most "works in my terminal,
breaks in CI" bugs are one of these.

## Buffering: why piped output arrives late or never
| Runtime | Terminal | Pipe/file | Fix for streaming output |
|---|---|---|---|
| C stdio | line-buffered | fully buffered (several KiB) | `fflush(stdout)` per record or `setvbuf(stdout, NULL, _IOLBF, 0)` |
| Python | line-buffered | block-buffered | `print(..., flush=True)` for NDJSON/progress; `python -u` or `PYTHONUNBUFFERED=1` when wrapping |
| Node | sync on POSIX, async on Windows | files sync; pipes async on POSIX, sync on Windows | never `process.exit()` after writing: set `process.exitCode` and return (pending pipe writes are dropped; shows up as truncated `tool \| jq` past ~64 KiB) |
| Go | unbuffered `os.Stdout` | unbuffered | wrap in `bufio.Writer` for speed and `Flush()` before exit, including error paths |
| Rust | `stdout()` is line-buffered | line-buffered | `lock()` + `BufWriter` for throughput; flush before exit; handle `BrokenPipe` |
- A crash or `os._exit`/`process.exit` skips buffered data: the last lines of a report vanish only when piped.
- Interleaving: stdout and stderr have separate buffers, so in a captured log errors can appear "before" the output that preceded them. Do not parse order across the two streams.

## Closed pipes (`tool | head`)
- Unix default for SIGPIPE is "terminate quietly", which is what users expect. Python ignores SIGPIPE and raises `BrokenPipeError`; Node ignores SIGPIPE (writes then error with `EPIPE`); Rust's `println!` panics on a closed pipe.
- Python pattern (from the docs): catch `BrokenPipeError` at the entry point, `os.dup2` a devnull fd onto stdout so the interpreter's final flush does not raise again, then exit 1. Do not set SIGPIPE to `SIG_DFL` in Python.
- Node: listen for `'error'` on `process.stdout` and exit quietly on `EPIPE`. Rust: write via `writeln!` and treat `ErrorKind::BrokenPipe` as success.

## Exit status
- Only 8 bits survive: `exit(256)` is seen as 0 and `exit(-1)` as 255. Keep codes in 0-125; 126/127 mean "found but not executable" / "not found" to shells; 128+N means "killed by signal N" (130 = SIGINT, 143 = SIGTERM).
- In shell scripts that run your tool in a pipeline, the pipeline's status is the last command's unless `set -o pipefail`: document that for users scripting `tool | jq`.
- Dying by a signal and exiting 130 are different to a parent shell: a `for` loop in bash keeps going after a child that exited 130, but stops when the child really died from SIGINT. The polite pattern after cleanup is: restore the default handler and re-raise the signal on yourself (C: `signal(SIGINT, SIG_DFL); raise(SIGINT);`). Node's default SIGINT/SIGTERM handlers exit with 128 + signal number on non-Windows.

## Signals and Ctrl-C
- Ctrl-C sends SIGINT to the whole foreground process group: your children already got it. Do not forward it again (double interrupt); wait for them with a bound, then exit.
- Children you start in their own session/group (`setsid`, `detached: true`, `start_new_session=True`) do NOT get Ctrl-C: forward SIGINT/SIGTERM yourself and kill the group (`os.killpg`, `process.kill(-pid)`) on timeout, or grandchildren survive and keep pipes open.
- Python signal handlers run only in the main thread, between bytecode instructions; a long C call delays them. Keep handlers to setting a flag or raising.
- Second Ctrl-C = force exit (MODULE rule 10). Restore terminal state (cursor visibility, raw mode, alternate screen) on every exit path, including signals.
- Windows: there are no POSIX signals. Ctrl-C arrives as SIGINT in Node and `KeyboardInterrupt` in Python; Node cannot receive a real SIGTERM there (it can be listened on but is not delivered), and `subprocess.kill()` terminates forcefully. Design graceful shutdown around Ctrl-C/Ctrl-Break and a stdin "quit" path for wrappers.
- Containers: as PID 1 the kernel applies no default action for signals without handlers, so an unhandled SIGTERM is ignored and Docker kills after the grace period. Use `docker run --init` (tini), exec-form `ENTRYPOINT ["tool"]` (not shell form, which makes `sh` PID 1 and swallows signals), or handle SIGTERM explicitly.

## Running child processes without hanging
- Deadlock classic: reading the child's stdout to EOF, then stderr, while the child blocks writing stderr into a full pipe (Linux default pipe capacity 64 KiB). Read both concurrently (`subprocess.run(capture_output=True)`/`communicate()`, Node stream events, Go `cmd.Output()` or two goroutines).
- Give every child a timeout; on timeout kill the process group, not just the PID, and still drain/close the pipes.
- Pass arguments as an array, put `--` before user-supplied paths, never build a shell string.
- Windows `.bat`/`.cmd`: since the April 2024 Node security releases (CVE-2024-27980), `spawn`/`spawnSync` of a `.bat`/`.cmd` without `shell: true` throws `EINVAL`; with `shell: true` you are back to cmd.exe quoting rules, so only pass sanitized arguments. npm shims (`npx`, `pnpm`) are `.cmd` files on Windows: resolve to the JS entry and run it with `process.execPath` instead where possible.
- Inherit stdio (`stdio: 'inherit'`) when the child talks to the user (prompts, colors); capture only when you parse.
- Propagate the child's failure: exit non-zero (often the child's own code) and say which command failed.

## Terminal capabilities
- TTY checks per stream (`isatty(1)` vs `isatty(2)`): progress on stderr can be a TTY while stdout is piped, the common `tool > out.json` case.
- Width: `COLUMNS` env first, then the terminal size API (`shutil.get_terminal_size()`, `process.stdout.columns` (undefined when piped), `golang.org/x/term.GetSize`, `terminal_size` crate); default 80 when unknown; never wrap or truncate when not a TTY.
- Display width is not string length: CJK and emoji take 2 cells, combining marks and Arabic harakat 0, and terminals disagree on some emoji. Use `wcwidth` (Python), `string-width` (npm), `unicode-width` (Rust), `go-runewidth` (Go). Mixed RTL text in tables renders unreliably in most terminals: prefer one record per line or `--json`.
- Escape sequences: Windows 10+ consoles support ANSI/VT sequences once virtual terminal processing is enabled (most libraries do it; Windows Terminal has it on). Strip all escapes when not a TTY or when `NO_COLOR` is set.
- Progress: redraw with `\r` on stderr, at most ~10 updates/s, finish with a newline; when not a TTY print occasional plain lines ("42/100 files") or nothing.
- Encoding: Python 3.15 defaults to UTF-8 mode (PEP 686), making stdio UTF-8; older Pythons on Windows use the console's wide API for the console but the ANSI code page for pipes, so Arabic output piped to a file could be mangled: set `PYTHONUTF8=1` or reconfigure `sys.stdout` for those versions.

## stdin conventions
- Accept `-` as "read stdin" for file arguments; read stdin only when it is not a TTY or when `-` is given explicitly, never wait silently on a terminal.
- Treat CRLF input (Windows editors, pasted text) as LF when parsing lines.
- Large input: stream line by line; do not `read()` everything unless the format requires it (JSON document).

## Symptom -> first three checks
| Symptom | Check first |
|---|---|
| No output until the program ends (only when piped) | block buffering; missing flush per record; `python -u` wrapper |
| Last lines missing in CI logs | `process.exit`/`os._exit` after writes; crash before flush; Go `bufio` not flushed on error path |
| Traceback/panic on `tool \| head` | BrokenPipe not handled; Rust `println!`; Python final flush (dup2 devnull) |
| Ctrl-C leaves child processes running | children in another process group; no group kill on timeout; Windows: no signal delivered |
| Docker stop takes 10 s then kills | PID 1 ignores SIGTERM: shell-form ENTRYPOINT, no `--init`, no handler |
| CLI hangs when running a subprocess | sequential reads of stdout then stderr; child waiting on stdin (pass `stdin=DEVNULL`); grandchild holding the pipe |
| Columns misaligned with Arabic/emoji | length used instead of display width; RTL in table cells |
| `spawn EINVAL` on Windows | `.cmd`/`.bat` spawned without `shell: true` (CVE-2024-27980 fix) |
| Script loop does not stop on Ctrl-C | tool exits 130 instead of re-raising SIGINT after cleanup |

## Sources
- Python `signal` docs (SIGPIPE note, handler threading): https://docs.python.org/3/library/signal.html
- Node.js `process` docs (signal events, `process.exit` vs pending writes, "A note on process I/O"): https://nodejs.org/api/process.html
- What's new in Python 3.15 (UTF-8 mode default, released 2026-10-09): https://docs.python.org/3/whatsnew/3.15.html
- Node.js April 2024 security releases (CVE-2024-27980, `.bat`/`.cmd` spawning): https://Nodejs.org/en/blog/vulnerability/april-2024-security-releases-2
