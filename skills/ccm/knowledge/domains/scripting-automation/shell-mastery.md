# Shell mastery: bash idioms that hold up in production
> Read when: writing or reviewing a non-trivial bash script: option parsing, arrays, traps and error reporting, tracing, parallel jobs with a limit, locking, dates, JSON/YAML with jq/yq, portability between GNU and BSD/macOS or BusyBox, bats tests, or deciding that the script should stop being bash. Verified 2026-12-21 (bash 5.3 release notes on bug-bash; GNU bash manual; ShellCheck 0.12.0 changelog).

`MODULE.md` has the strict-mode skeleton and its holes. This file is the next layer: the constructs a shell expert reaches for, with the bash version each needs (`echo "${BASH_VERSINFO[0]}.${BASH_VERSINFO[1]}"`; macOS ships 3.2, so test there or require Homebrew bash).

## 1. Version map: what you can rely on
| Feature | Needs | Use for |
|---|---|---|
| `mapfile -t arr < <(cmd)` / `readarray` | 4.0 | lines into an array without word splitting |
| `mapfile -d '' arr < <(find ... -print0)` | 4.4 | NUL-separated file lists |
| `${var@Q}` (shell-quoted value) | 4.4 | logging a command so it can be copy-pasted safely |
| `printf '%(%F %T)T' -1` | 4.2 | timestamps without forking `date` |
| `wait -n` | 4.3 | bounded parallel pool |
| `wait -n -p pid_var` | 5.1 | know which job finished |
| `EPOCHSECONDS`, `EPOCHREALTIME` | 5.0 | durations without `date` |
| `${ cmd; }` and `${| cmd; }` command substitution in the current shell (no fork) | 5.3 (2025-07) | hot loops; the second form returns `REPLY` |
| `GLOBSORT`, `BASH_TRAPSIG`, `source -p PATH`, `shopt -s array_expand_once` | 5.3 | sorted globs (e.g. by mtime), signal number inside a trap |
Bash 5.3 also changed `test` parsing with parentheses and more than four arguments: prefer `[[ ]]` and avoid `test \( ... \)` chains. Guard new syntax: `(( BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 3) )) || { echo "needs bash 5.3" >&2; exit 2; }`.

## 2. Options: a parser that handles real input
```bash
usage() { printf 'usage: %s [-n] [--out DIR] SRC...\n' "${0##*/}" >&2; exit 2; }
dry_run=0 out=./out
while (($#)); do
  case $1 in
    -n|--dry-run) dry_run=1 ;;
    -o|--out) [[ $# -ge 2 ]] || usage; out=$2; shift ;;
    --out=*) out=${1#*=} ;;
    -h|--help) usage ;;
    --) shift; break ;;
    -*) printf 'unknown option: %s\n' "$1" >&2; usage ;;
    *) break ;;
  esac
  shift
done
(($#)) || usage   # remaining "$@" are positional
```
`getopts` is POSIX and fine for short options only; it cannot parse `--long`. Exit 2 on usage errors (same convention as `../cli-tools/MODULE.md`).

## 3. Errors you can locate
```bash
set -Eeuo pipefail                       # -E: ERR trap is inherited by functions and subshells
trap 'rc=$?; printf "%s:%s: %s exited %s\n" "${BASH_SOURCE[0]}" "$LINENO" "$BASH_COMMAND" "$rc" >&2' ERR
trap cleanup EXIT
trap 'exit 130' INT; trap 'exit 143' TERM  # run EXIT cleanup, keep conventional codes
```
- Without `-E`, the ERR trap does not fire inside functions, which is where most failures happen.
- The EXIT trap runs on normal exit, `exit`, and after INT/TERM traps that call `exit`; keep cleanup idempotent (it may run after partial setup).
- To let a parent see a real signal death, reset and re-raise: `trap - INT; kill -INT "$$"`.

## 4. Tracing without leaking
- `PS4='+ ${BASH_SOURCE##*/}:${LINENO}:${FUNCNAME[0]:-main}: '` then `set -x` gives file:line for every traced command.
- Send the trace elsewhere: `exec {xfd}>>/tmp/trace.log; BASH_XTRACEFD=$xfd` keeps stderr clean for users.
- Wrap secrets: `{ set +x; } 2>/dev/null; curl -H "Authorization: Bearer $TOKEN" ...; set -x`. CI log masking is exact-match; a derived or URL-encoded token is printed in clear.
- Log commands reproducibly with `printf '%s\n' "${cmd[*]@Q}"` (4.4+) instead of `echo "$cmd"`.

## 5. Arrays, quoting and safe expansion
- Build commands as arrays and append conditionally: `args=(--archive --delete); ((dry_run)) && args+=(--dry-run); rsync "${args[@]}" -- "$src/" "$dst/"`.
- `"${arr[@]}"` keeps elements; `"${arr[*]}"` joins with the first char of `IFS`. Empty arrays under `set -u` are safe from bash 4.4; on 3.2 use `${arr[@]+"${arr[@]}"}`.
- Parameter expansion instead of subprocesses: `${path##*/}` (basename), `${path%/*}` (dirname), `${f%.tar.gz}`, `${s//,/ }`, `${s^^}` (upper, 4.0+), `${var:?message}` to fail fast on missing input.
- `read -r` always (without `-r`, backslashes are eaten); `IFS= read -r` to keep leading spaces; `while IFS= read -r line || [[ -n $line ]]` to keep a last line without newline.
- Process substitution hides the producer's exit status: `mapfile -t rows < <(producer)`; then `wait $!` (4.4+) to collect it, or write to a temp file and check `producer > "$tmp"` explicitly.

## 6. Bounded parallelism with error collection
```bash
max=4 fail=0
for f in "${files[@]}"; do
  while (( $(jobs -rp | wc -l) >= max )); do wait -n || fail=1; done
  process "$f" &
done
while (( $(jobs -rp | wc -l) > 0 )); do wait -n || fail=1; done
exit "$fail"
```
For simple fan-out with NUL-safe input prefer `find ... -print0 | xargs -0 -P "$(nproc)" -n 1 ./process-one`; `xargs` exits 123 if any invocation failed. Never background jobs without waiting: the script "succeeds" while children still fail.

## 7. Locking, idempotency, atomic files
- Single instance: `exec 9>"/run/lock/${0##*/}.lock"; flock -n 9 || { echo "already running" >&2; exit 0; }` (exit 0 so a timer does not alert on an expected overlap; use a distinct code if you need to know).
- Atomic write: `tmp=$(mktemp "${target}.XXXXXX")`, write, `sync` if durability matters, `mv -f -- "$tmp" "$target"` (same filesystem, so the rename is atomic).
- Re-runnable steps: test the end state, not a marker file you might forget to clean (`id -u app &>/dev/null || useradd ...`, `grep -qxF "$line" "$file" || printf '%s\n' "$line" >> "$file"`).

## 8. Dates and time zones
- UTC in machine output: `TZ=UTC printf '%(%Y-%m-%dT%H:%M:%SZ)T\n' -1`.
- Durations: `start=$EPOCHREALTIME; ...; printf '%.3f s\n' "$(bc <<<"$EPOCHREALTIME - $start")"` or integer `EPOCHSECONDS`.
- Date math is where GNU and BSD diverge most (`date -d` vs `date -v`); do it in Python or with GNU `date` explicitly required.

## 9. JSON and YAML from shell
- jq: pass values with `--arg`/`--argjson`, never by splicing strings into the filter (`jq --arg id "$id" '.items[] | select(.id == $id)'`); `-e` makes "null/false" an exit 1; `-r` with `@tsv`/`@sh` for safe shell consumption: `jq -r '.users[] | [.id, .email] | @tsv'`.
- Build JSON with `jq -n --arg name "$name" '{name: $name}'`, never with `printf '{"name":"%s"}'` (quotes and Arabic text break it).
- yq: two incompatible tools share the name (Go `mikefarah/yq` v4 and the Python jq wrapper); pin which one in the script's dependency check (`yq --version`).
- `LC_ALL=C` speeds up `sort`/`grep` but treats UTF-8 as bytes: character classes and case-folding break on Arabic. Use `C.UTF-8` when text matters.

## 10. Portability cheat sheet
| Task | GNU (Linux) | BSD/macOS | Portable choice |
|---|---|---|---|
| In-place edit | `sed -i 's/a/b/' f` | `sed -i '' 's/a/b/' f` | `sed 's/a/b/' f > tmp && mv tmp f`, or `perl -pi -e` |
| Absolute path | `readlink -f p` | `realpath p` (recent macOS; older releases lack it) | `cd -- "$(dirname -- "$p")" && pwd -P` |
| File mtime | `stat -c %Y f` | `stat -f %m f` | `find f -printf` is GNU-only too: branch on `uname` |
| Base64 decode | `base64 -d` | `base64 -D` (older) / `-d` | `openssl base64 -d` |
| Extended regex grep | `grep -E` | `grep -E` | `grep -E` (never `egrep`) |
| Number of CPUs | `nproc` | `sysctl -n hw.ncpu` | `getconf _NPROCESSORS_ONLN` |
BusyBox (Alpine) lacks many GNU flags too: test the script in the actual container image.

## 11. Testing shell code
- bats-core with `bats-assert`/`bats-support`: `run ./script.sh --dry-run src; assert_success; assert_output --partial 'would copy'`.
- Mock external commands with PATH shims: put a fake `curl` in `$BATS_TEST_TMPDIR/bin`, prepend it to `PATH`, record its arguments to a file, assert on them.
- Structure scripts as functions plus `main "$@"` guarded by `[[ ${BASH_SOURCE[0]} == "$0" ]] && main "$@"` so tests can `source` the file and call functions directly.
- ShellCheck with `-x` (follow `source`), `# shellcheck source=lib/common.sh` for dynamic paths; CI runs `shellcheck -S warning` and `shfmt -d`.
- ShellCheck 0.12.0 (2026-12-02) adds checks worth knowing before they show up in CI: SC2337 (`cmd | grep -q x` under `pipefail`: grep exits on the first match, `cmd` dies of SIGPIPE and the pipeline reports failure; use `cmd | grep x >/dev/null`, which reads to the end, or `grep -q x < <(cmd)`), SC2336 (`cp -R`, not `cp -r`), SC2339-SC2341 (exit/return values), `--extended-analysis=local` for large repos, `--files-from`, and `shellcheck.*` keys in `.editorconfig`. SC3040 now accepts `set -o pipefail` in `sh` scripts because POSIX.1-2024 standardised it; confirm your actual `sh` (dash, BusyBox) supports it before relying on that.

## 12. When to leave bash
Rewrite in Python (PEP 723 + `uv run`) or the project's language when any of these appear: data structures beyond flat arrays, JSON transformations longer than one jq line, floating-point math, retries with backoff and timeouts per call, more than ~100 lines of logic, or the script must run natively on Windows.

## Sources
- Bash 5.3 release announcement (bug-bash, 2025-07): https://lists.gnu.org/archive/html/bug-bash/2025-07/msg00005.html
- GNU Bash reference manual: https://www.gnu.org/software/bash/manual/bash.html
- ShellCheck changelog (v0.12.0, 2026-12-02): https://github.com/koalaman/shellcheck/blob/master/CHANGELOG.md
- Google Shell Style Guide (CC-BY 3.0, ideas adapted): https://google.github.io/styleguide/shellguide.html
