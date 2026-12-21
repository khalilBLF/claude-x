# Config, credentials and local state for CLIs
> Read when: deciding where a CLI keeps config, caches, logs or tokens; `tool login` / `auth` commands (OAuth device flow, browser loopback, API tokens); profiles and multiple accounts; project config files (`.toolrc`, `tool.toml`) and precedence bugs; two invocations corrupting a state file; CI and headless use. Verified 2026-12-21 on rfc-editor.org (RFC 8628, RFC 8252) and freedesktop.org conventions.

`MODULE.md` fixes the precedence order (flags > env > project > user > system) and bans secrets in flag values. This file is how top CLIs implement that without leaking tokens or surprising users. Generic OAuth/OIDC server design is domain `auth-identity`.

## 1. Where each kind of file goes
| Kind | Linux (XDG) | macOS | Windows | Lose it = |
|---|---|---|---|---|
| Config (user edits) | `$XDG_CONFIG_HOME/tool` (default `~/.config/tool`) | `~/Library/Application Support/tool` (or XDG paths for dev tools users expect in `~/.config`) | `%APPDATA%\tool` | user's settings |
| Data (must keep) | `$XDG_DATA_HOME/tool` (`~/.local/share`) | `~/Library/Application Support/tool` | `%LOCALAPPDATA%\tool` | real loss |
| State (history, last run) | `$XDG_STATE_HOME/tool` (`~/.local/state`) | same as data | `%LOCALAPPDATA%\tool` | minor |
| Cache (rebuildable) | `$XDG_CACHE_HOME/tool` (`~/.cache`) | `~/Library/Caches/tool` | `%LOCALAPPDATA%\tool\cache` | nothing |
| Sockets, locks, PIDs | `$XDG_RUNTIME_DIR` (0700, gone at full logout; no default: fall back to a 0700 dir you create) | `$TMPDIR` | `%TEMP%` | nothing |
- XDG variables that are unset, empty or relative are ignored per the spec: fall back to the defaults above, never resolve a relative value against the cwd.
- Use the platform API, not string literals: Go `os.UserConfigDir()`/`os.UserCacheDir()`, Python `platformdirs`, Rust `directories`/`dirs`, Node `env-paths`. Honour an explicit override (`TOOL_CONFIG_DIR`) for tests and containers.
- Pick once and keep it: moving the config dir later needs a migration that reads the old path, writes the new one and says so once.
- Never write into the current directory or the install directory unless the user asked (a project file, `--output`).

## 2. Config that users can debug
- Formats: TOML for hand-edited config (comments, no indentation traps); JSON for machine-written state. Write a `version` key so you can migrate.
- Unknown keys: warn with the file and line, never silently ignore (typos otherwise look like bugs).
- `tool config list --show-origin` (git-style) printing each effective value and where it came from (flag, env `TOOL_X`, project file, user file, default) ends most "my setting is ignored" reports.
- Env names: one prefix (`TOOL_`), upper snake case mirroring the config key; document them in `--help`.
- Project config discovery: walk up from the cwd to the repository root (stop at the first `.git` or at `$HOME`), first match wins; print the path in `--verbose`.
- **Project config is untrusted input.** A cloned repo can ship a `tool.toml`: never run commands, hooks, plugins or set an API endpoint/token from it without an explicit trust step (`tool trust`, stored per path + content hash, like `direnv allow` or git's `safe.directory`). Otherwise `git clone && tool build` is remote code execution.

## 3. Logging in from a terminal
| Situation | Flow | Facts that decide it |
|---|---|---|
| Desktop with a browser | Authorization code + PKCE with a loopback redirect | redirect to `http://127.0.0.1:<ephemeral port>/callback` (and `[::1]`); the server must accept any port; `localhost` is NOT RECOMMENDED (RFC 8252); PKCE is mandatory for native clients |
| SSH session, container, no browser | Device authorization grant (RFC 8628) | show `user_code` + short `verification_uri`; poll at `interval` (default 5 s); on `slow_down` add 5 s for all later polls; stop on `access_denied` / `expired_token` |
| CI, scripts | Token from env (`TOOL_TOKEN`) or `--token-file`; never an interactive login | no prompt when not a TTY (MODULE rule 6); short-lived tokens via OIDC federation where the platform offers it |
| Paste a personal token | read from stdin (`tool auth login --with-token < token.txt`) | never as a flag value |
- Print the verification URL and code even when you also open the browser: the browser may open on another machine (SSH) or not at all.
- Device flow phishing: tell the user to enter the code only if they started the login on this machine; servers should confirm device possession.
- After login, call an identity endpoint and print who is logged in and to which host/org; `tool auth status` shows it (never the token); `tool auth token` prints the token for scripts on explicit request.
- Logout revokes server-side when the API supports it, then deletes local copies.

## 4. Storing credentials
- Default: the OS store: macOS Keychain, Windows Credential Manager, Secret Service/libsecret on Linux desktops (Go `zalando/go-keyring`, Python `keyring`, Rust `keyring`, Node `@napi-rs/keyring`).
- Headless Linux has no Secret Service: fall back to a file under the config dir created with mode 0600 (and the dir 0700) and print a one-time warning naming the file. Refuse to read a credentials file readable by group/others (like ssh does), or at least warn.
- Key the entry by host and account so profiles and several accounts work; `--profile` / `TOOL_PROFILE` select one.
- Never write tokens into the main config file the user is likely to paste into an issue or commit (keep a separate `credentials` file or the keychain).
- Refresh tokens: refresh shortly before expiry, tolerate a few minutes of clock skew, and serialize refreshes across concurrent invocations (section 5) so two processes do not burn a rotating refresh token.

## 5. State shared by concurrent invocations
- Users run your tool in parallel (shell loops, editors, CI matrix). Writes: write to a temp file in the same dir, `fsync`, rename over the target (atomic on POSIX and NTFS same-volume).
- Read-modify-write (token refresh, counters, caches with indexes): take an advisory lock (`flock`/`LockFileEx` via a lock library) with a timeout and a message naming the holder PID; never a "lock" that is just a file that exists (stale after a crash).
- Caches carry the tool version and an expiry; on a schema change, delete and rebuild, never crash on an old cache.
- SQLite for real local state (WAL + `busy_timeout`) beats hand-rolled JSON once two processes write.

## 6. Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| "My setting is ignored" | env var or project file overriding (`config list --show-origin`) | wrong config dir on this OS | typo key silently ignored |
| Login works on laptop, hangs over SSH | loopback flow waiting for a browser | no device-flow fallback | URL not printed |
| Device flow gets `slow_down` repeatedly | interval not increased by 5 s | interval reset per poll | several processes polling |
| Token in a bug report | token stored in main config | `--verbose` dumps headers | token passed as a flag (shell history) |
| Random logouts with two terminals | concurrent refresh with rotating refresh tokens | no lock around refresh | clock skew |
| Corrupt JSON state after Ctrl-C | non-atomic write | no temp+rename | two writers without a lock |
| CI asks for a browser login | interactive login not gated on TTY | `TOOL_TOKEN` not honoured | keyring unavailable error not handled |
| Cloned repo changed the API endpoint | project config trusted blindly | no trust prompt | endpoint/token keys allowed in project scope |

## Sources
- RFC 8628, OAuth 2.0 Device Authorization Grant: https://www.rfc-editor.org/rfc/rfc8628
- RFC 8252, OAuth 2.0 for Native Apps (loopback redirect, PKCE): https://www.rfc-editor.org/rfc/rfc8252
- XDG Base Directory Specification: https://specifications.freedesktop.org/basedir-spec/latest/
