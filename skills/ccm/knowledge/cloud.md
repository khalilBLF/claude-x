# Cloud and sandboxed sessions (Claude Code on the web, remote containers, CI)

Read when the session runs in a remote sandbox rather than on the user's own machine: no local desktop, an HTTPS proxy in the environment, an ephemeral disk, or a user working from a phone. Run `kit/doctor.mjs` first: it reports which checks can actually run here. Facts below match Claude Code's cloud docs as of 2026-12 (Anthropic-hosted environments; a self-hosted runner has its own image and network).

## The disk is temporary; git is the delivery channel
- A cloud session starts from a fresh clone. An idle VM pauses with its files kept, but a paused VM can be reclaimed: then the conversation comes back and the disk, running commands and subagents do not. Anything not committed and pushed can disappear. Agree once how work leaves the sandbox (usually: commit to a feature branch, push, open a PR), then checkpoint at feature boundaries. Never push to the default branch, force-push or merge without an explicit yes.
- `.claude/settings.json` hooks, `.claude/agents/`, `.claude/ultron/`, `.claude/rules/` and the CLAUDE.md block are part of the clone: once committed, the harness runs in every later single-repository session on that repo. Exceptions: the repository's `allow` permission rules do not apply (no workspace trust), and threads inside a claude.ai project start without the repository's hooks: there, enforce SKILL.md section 2 yourself.
- `.ultron/` (logs, screenshots, the local evidence ledger and its key) is git-ignored by init. On a fresh clone, features verified elsewhere show UNVERIFIED until `feat.mjs verify --passed` re-proves them here.
- **Shared evidence:** set `ULTRON_LEDGER_KEY` (32+ random characters, e.g. `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`) as a cloud environment variable and as a GitHub Actions secret. The ledger then lives in the committed `ultron-evidence.json`, signed with that key: every sandbox and CI job with the same key accepts it, while a hand edit, a merge or anyone without the key breaks the signature (features turn UNVERIFIED). Never commit the key; rotating it means re-verifying once.
- Long task: write HANDOFF.md at phase boundaries, not only at the end.

## Network goes through a policy proxy
- Default access is **Limited**: package registries, GitHub, common container registries and cloud SDK hosts are reachable; arbitrary sites are not unless the user adds them (or picks **Full**). A `403` from the proxy (`CONNECT tunnel failed, response 403`, `net::ERR_TUNNEL_CONNECTION_FAILED`) is a policy decision: report NOT_RUN(unavailable) with the host and ask the user to allow it if it matters; do not retry it, never disable TLS verification or unset `HTTPS_PROXY`.
- Certificate errors mean the tool ignores the preset CA bundle: point that tool at it through its own option or variable (`NODE_EXTRA_CA_CERTS` for Node, `REQUESTS_CA_BUNDLE`/`SSL_CERT_FILE` for Python); `NODE_EXTRA_CA_CERTS` in `.claude/settings.json` `env` is ignored in cloud sessions.
- Fonts, images or APIs fetched at build time can fail here and work in production: label it an environment limit, not a code bug. Self-host fonts when the design depends on them.
- `gh`: REST works (`gh api repos/{owner}/{repo}/pulls -f title=... -f head=<branch> -f base=main -F body=@<body-file>`, after the user's yes); subcommands that use GraphQL (`gh pr`, `gh issue`) are rejected by the GitHub proxy. Prefer the session's built-in GitHub tools for PRs.
- `pkg.mjs` reports "NOT verified" when the registry is unreachable; that is not "ok".

## Toolchain and services
- Ubuntu 24.04 x86_64, about 4 vCPU, 16 GB RAM, 30 GB disk. Node 22 is the default and Node 24 is at `/opt/node24/bin` (put it first on `PATH` in the same command); Python 3 with pip, uv, poetry, ruff, pytest; Docker with compose; Java 21, Go, Rust, PHP 8.3, Ruby. `check-tools` prints versions.
- PostgreSQL 16 and Redis 7 are installed but stopped: `service postgresql start`, `service redis-server start`. Prefer them to mocks for integration tests.
- Bash commands time out at 2 minutes unless the call asks for more (10 minutes max): pass the timeout for gate, smoke, flow and feat (SKILL.md section 3).
- Installs made mid-session do not carry to the next session; a setup script in the environment does (cached when it finishes in about five minutes).

## Browsers
- The environment ships Chrome for Testing at `/usr/bin/google-chrome` (`CHROME_PATH`); Playwright may or may not be preinstalled. The kit and `design/scripts` resolve Playwright from the project, then `ULTRON_MODULES_DIR`, `NODE_PATH` and the global npm root, and try `/usr/bin/google-chrome` and `ULTRON_CHROME`. If not: `q.mjs npm i -D -E playwright` in the project; `npx playwright install chromium` only when the doctor says no browser launches.
- Missing browser = flow/smoke UI steps NOT_RUN(unavailable), never PASS.

## The user cannot open localhost
- Show, do not describe: run `smoke.mjs --shots` and send the contact sheet (`.ultron/shots/sheet.png`) or `ud-check` screenshots; quote evidence lines from flows.
- A live preview needs a deploy (SHIP mode, only when asked): a preview deployment on the user's hosting through its connector or CLI, then `preview.mjs <url>`.
- In the delivery message, "how to run it" becomes the PR link plus the preview URL, or the one command for the user's own machine.

## Secrets and accounts
- Never write secrets into files or commit them. Environment variables are readable by everyone who uses the environment: an API key the code calls with belongs in the environment's **network secrets** (the agent proxy attaches it to requests for the listed hosts; it never appears inside the VM), the rest in variables. `.env.example` lists names only; code reads values from the environment.
- Changed variables reach a running session only after its VM restarts: pass a new value on the command itself (`LOG_LEVEL=debug npm test`) or start a new session.
- Test with sandbox keys and test accounts; real payments and real user data stay out of the sandbox.

## Processes
- No foreground dev servers or watchers (the hook blocks them); smoke and flow start and stop the app. Kill anything you started in the background before finishing.
- Prefer `q.mjs` for installs and builds: proxy and sandbox output is long and noisy, and logs are kept redacted in `.ultron/logs/`.

## Plugin and CI in remote sessions
- The Claude Code Max plugin (built by `scripts/build-plugin.mjs`) carries its hooks into every session without committing anything to the project. On a machine: `/plugin marketplace add <repo>` then install. For cloud sessions it must be added to the claude.ai account (claude.ai/customize/plugins: marketplace or upload), then a new session started; plugins installed on the user's computer do not reach the cloud. A project that ran `init.mjs` keeps its own hooks and the plugin steps aside.
- `init.mjs . --ci` adds `.github/workflows/ultron.yml`: the same gate, features, smoke, visual and preflight checks on every pull request, with evidence uploaded as an artifact. CI is where Windows/macOS or heavier checks run when the sandbox cannot.
- Context: cloud sessions compact on their own; set `CLAUDE_CODE_AUTO_COMPACT_WINDOW=150000` in the environment's variables to compact earlier (a bare number is tokens).
