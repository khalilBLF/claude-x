# Incident: a dependency, action or image you use is compromised

> Read when: a package, GitHub Action, container image or tool in your tree is reported malicious or hijacked (worm, account takeover, protestware, backdoor), or a scanner flags malware in the lockfile. Verified: 2026-12-21.

## 0. First ten minutes
1. Freeze: pause merges and deploys that would install dependencies; cancel running CI on affected repos.
2. Get the facts from the advisory (GHSA type malware, OSV `MAL-` ids, registry notice, vendor write-up): exact package names, versions, publish time window, payload behaviour (what it reads, where it sends it, persistence).
3. Decide exposure by time, not by current state: any install that resolved a bad version during the window may have executed the payload, even if the lockfile was later fixed.

## 1. Scope: where could it have run?
| Place | How to check |
|---|---|
| Lockfiles on every branch | `git log -p -S'<pkg>@<bad-version>' -- '**/package-lock.json' '**/pnpm-lock.yaml'` per repo; org-wide code search for the name and version |
| CI runs during the window | workflow run logs mentioning the package; jobs that ran `npm install`/`npm ci` with a lockfile containing it; which secrets those jobs had |
| Developer machines | anyone who ran installs in affected repos in the window; global installs (`npm ls -g`) |
| Container images | SBOMs of images built in the window (`grype sbom:…`), registry image list by build time |
| Caches | npm/pnpm store caches in CI, artefact caches, proxy registries (Artifactory/Nexus) that cached the bad tarball |
| Actions | `uses: owner/action@<tag>` resolved during the window (tag repointing: tj-actions/changed-files, March 2025) |

## 2. Contain and eradicate
1. Block the bad versions at the proxy registry or with an override to a known-good version; purge the bad tarballs from caches and the proxy, and purge GitHub Actions caches a fork-triggered job could have written.
2. Contain persistence on every host that ran the payload *before* revoking its stolen tokens when the write-up mentions a watchdog: the May 2026 "Mini Shai-Hulud" payload (TanStack, 2026-05-11) daemonized, persisted via `.claude/settings.json` and `.vscode/tasks.json`, and ran a dead-man's switch that deletes the home directory once the stolen GitHub token is revoked. Order: isolate the machine (network off), stop the monitor process/service, remove the hooks, then rotate. With no such behaviour reported, rotate immediately.
3. Rotate every secret readable by any process that ran the payload: CI secrets of affected jobs, cloud credentials, npm/PyPI tokens, GitHub PATs and `gh` tokens on dev machines, SSH keys, Vault/Kubernetes credentials, agent CLI sessions, `.env` values. Assume exfiltration if the payload reads env or files.
4. Hunt for persistence the payload is known for. 2025 Shai-Hulud waves: unexpected public repositories in your org/users (exfiltration dumps), new self-hosted runners, new or modified workflow files, new deploy keys/PATs, packages published from your accounts in the window. 2026 wave: editor and agent config hooks (`.vscode/tasks.json`, `.claude/settings.json`), dead-drop commits via the GitHub API, traffic to P2P messenger infrastructure (block at DNS, not IP).
5. Rebuild affected images and artefacts from clean caches; redeploy; revoke/withdraw artefacts built in the window (they may embed the payload).
6. If your own packages were republished by the attacker: follow `package-publishing` (`lifecycle-semver.md` compromised-release runbook).

## 3. Prove it is gone
- Lockfiles on all branches free of the bad versions; CI uses frozen installs; caches purged.
- Org audit log reviewed for the window (token creation, runner registration, repo creation, workflow changes, publish events).
- Secrets rotation list complete, with owner and timestamp per secret.
- Scanners (`osv-scanner`, Socket, ecosystem audit) clean on default and release branches.

## 4. Communicate
- Internal: what ran where, which secrets were rotated, residual risk.
- Customers/users if your shipped artefacts contained the payload: versions, window, actions they must take. EU CRA manufacturers: an actively exploited vulnerability or severe incident affecting your product may trigger the 24 h early warning via ENISA's Single Reporting Platform (since 2026-09-11); escalate to the user's legal/compliance owner.

## 5. Make the next one cheaper
| Lesson | Control |
|---|---|
| Payload ran in `preinstall` | build-script allowlist (pnpm default), `ignore-scripts` for npm |
| Bad version adopted within hours | cooldown in the package manager and the bot (3-7 days) |
| CI install step could read deploy secrets | split install/test jobs (no secrets) from deploy/publish jobs |
| Action tag repointed | action lockfile / full SHA pins, Dependabot for actions |
| Exfiltrated npm tokens republished packages | trusted publishing, stage-only, "disallow tokens" (`package-publishing`) |
| Did not know which images had it | SBOM per image, stored and searchable |
| Long-lived cloud keys on laptops | SSO-issued short-lived credentials, hardware-backed SSH keys |
| Fork PR poisoned the cache a release job restored and stole its OIDC token (TanStack 2026) | no `pull_request_target` with fork code; separate cache keys for release; `id-token: write` only on the publish job; trusted publishing pinned to workflow + branch |
| Malicious versions carried valid provenance | cooldown plus behaviour scanning; provenance proves the pipeline, not the code |

## 6. Symptom → first three checks
| Signal | 1 | 2 | 3 |
|---|---|---|---|
| Scanner flags `MAL-` advisory in lockfile | was the version installed anywhere (CI logs, images)? | which secrets did those jobs have? | is the version still in caches/proxy? |
| Unknown public repo appeared in the org | its contents (exfil dump?) and creator token | audit log for that token's other actions | rotate that user's credentials |
| New self-hosted runner nobody added | registration time vs install times | runner host access | remove runner, rotate org tokens |
| Package of yours has a version you did not publish | registry publish log/IP | tokens with publish rights | deprecate/yank, rotate, trusted publishing only |

## Sources
- TanStack / Mini Shai-Hulud (2026-05-11) analysis: https://snyk.io/blog/tanstack-npm-packages-compromised ; timeline: https://infoq.com/news/2026/05/tanstack-supply-chain-attack
- Shai-Hulud 2.0 (2025): https://blog.checkpoint.com/research/shai-hulud-2-0-inside-the-second-coming-the-most-aggressive-npm-supply-chain-attack-of-2025/
- EU CRA reporting: https://digital-strategy.ec.europa.eu/en/policies/cra-reporting
