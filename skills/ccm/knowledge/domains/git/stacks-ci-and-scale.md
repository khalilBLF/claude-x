# Stacks, merge queues, CI clones and big repositories

> Read when: working with stacked branches or GitHub stacked pull requests, rebasing many branches at once (agents, automation), a merge queue, choosing clone depth/filters in CI, a tool in CI that needs history (changelog, versioning, `git describe`, blame, commit linting), or a slow `git status`/`clone`/`log` in a large repo or many worktrees.

## 1. Stacked branches locally
- One small branch per reviewable step, each based on the one below: `main <- feat-a <- feat-b <- feat-c`.
- `git config rebase.updateRefs true` (or `--update-refs` per run): rebasing the top branch force-updates every branch that points into the rebased range, so the whole stack moves in one command: `git rebase --update-refs origin/main feat-c`. Branches checked out in another worktree are NOT moved: keep stack branches out of other worktrees or move them by hand.
- After the bottom PR is squash-merged, its commits no longer exist on `main`: rebase the rest with `git rebase --onto origin/main feat-a feat-c` (plus `--update-refs`) so the already-merged commits are dropped instead of conflicting.
- Push the stack with `git push --force-with-lease --force-if-includes origin feat-a feat-b feat-c` (own branches only).
- Review each layer against its parent; the bottom layer must make sense if the rest is abandoned.

## 2. GitHub stacked pull requests (generally available 2026-10-06)
- Create on the website or with the `gh stack` extension: `gh stack init --base main <first-branch>`, then `gh stack rebase` and `gh stack push` to keep layers rebased and pushed.
- Rules, required reviews, status checks and CODEOWNERS are evaluated against the stack's base (trunk), and workflows on `pull_request` to the base run for every PR in the stack. A PR merges only when it and every PR below it meet the requirements; the stack needs a linear history.
- Merge commit, squash and rebase are all supported; the PRs land as one atomic operation. When the bottom merges, the rest is rebased automatically.
- A rebase that leaves a PR's diff unchanged keeps its approvals even with "dismiss stale approvals" on.
- Merge queue: the stack is queued in order; ejecting one PR removes every PR above it; the queue may exceed its group size by up to 50% to keep a stack together.
- Limits: one repository only (no cross-fork stacks); bypass rules apply only to the bottom PR.

## 3. Rebasing without a worktree: `git replay` (experimental)
`git replay` replays a commit range onto a new base without touching the index or working tree, and works in bare repositories: right for bots and agents that rebase many branches in parallel.
```sh
git replay --onto origin/main origin/main..feat-c            # moves branches in the range (like --update-refs)
git replay --contained --onto origin/main origin/main..feat-c # also updates every branch pointing into the range
git replay --advance main topic~3..topic                      # cherry-pick onto main and advance main
git replay --ref-action=print --onto origin/main origin/main..feat-c | git update-ref --stdin   # inspect first
```
Default ref action updates refs atomically; exit status 1 means conflicts (nothing to resolve interactively: fall back to `git rebase` in a worktree). The manual marks the command experimental: pin the Git version in automation and re-check options after upgrades.

## 4. Merge queues and semantic conflicts
Two PRs can each be green against `main` and break it together (one renames a function, the other adds a caller). A merge queue tests each PR on top of `main` plus the PRs ahead of it, then merges in order. Workflows must also run on the queue's event (`merge_group` on GitHub). Details of queue configuration: `../ci-cd-release/github-actions-advanced.md`.

## 5. CI clones: depth, filters, credentials
`actions/checkout` (current major v7) defaults: `fetch-depth: 1`, no tags (`fetch-tags: false`), no LFS (`lfs: false`), `persist-credentials: true`.

| The job needs | Clone with |
|---|---|
| Build and test only | defaults (depth 1) |
| `git describe`, version from tags, changelog, commit-lint over a range, `merge-base` with `main`, blame-based tools, coverage diff vs base | `fetch-depth: 0` plus `filter: blob:none`: full commit and tree history, file contents fetched on demand. Much cheaper than a full clone on big repos |
| Only the diff against the PR base | `fetch-depth: 0` with a blob filter, or fetch the base explicitly (`git fetch --no-tags origin main` then `git merge-base`); `git fetch --deepen=<n>` to extend a shallow clone stepwise |
| A subset of a monorepo | `sparse-checkout: |` with the needed directories (cone mode by default) |
| One exact commit, nothing else | `git clone --revision=<sha-or-ref>` (detached, no branches created) |

- Shallow clones break `merge-base`, `log`, `blame` and `bisect` silently (wrong or missing results, not errors): check `git rev-parse --is-shallow-repository` in scripts that need history.
- `persist-credentials: true` leaves the token usable by later steps (v6 moved it from `.git/config` to a file under `$RUNNER_TEMP`, but it is still available to the job). Set `persist-credentials: false` whenever later steps run code you do not trust (PR code, third-party actions, package install scripts) and the job does not need to push.
- `--filter=blob:none` (blobless) is the right default for developer clones of big repos; treeless (`tree:0`) suits throwaway CI builds that never walk history, because history commands then fetch trees on demand and get slow.

## 6. Big repositories and many worktrees
- Measure first: `time git status`, `GIT_TRACE2_PERF=1 git status 2>&1 | tail`, `git count-objects -vH`.
- `scalar clone <url>` (ships with Git) sets up a big-repo clone in one step: commits and trees only (blobs on demand), sparse checkout starting with top-level files (`--full-clone` to disable), background maintenance, and recommended config (index v4 with threads, untracked cache, commit-graph with changed-path Bloom filters, `status.aheadBehind=false`). `scalar register` applies the same to an existing clone; `scalar reconfigure --all` after Git upgrades.
- Background maintenance: `git maintenance start` schedules the `incremental` strategy (hourly prefetch and commit-graph, daily loose-objects and incremental-repack, weekly pack-refs, no `gc`); for big repos the docs recommend the `geometric` strategy (`maintenance.strategy`).
- File system monitor: `git config core.fsmonitor true` starts Git's built-in daemon so `status` stops scanning the whole tree. On Linux it uses inotify: raise `fs.inotify.max_user_watches` for large trees. It refuses network-mounted repos unless `fsmonitor.allowRemote=true` (experimental).
- Sparse checkout in cone mode (`git sparse-checkout set apps/web packages/ui`) plus `git config index.sparse true` keeps the index small too.
- Many agent worktrees: each worktree is a full checkout (disk and install time), objects are shared. Combine with sparse checkout per worktree, `git worktree lock` for worktrees on removable or network storage, `git worktree prune` after deleting directories by hand, `git worktree repair` after moving the main repo, and `extensions.worktreeConfig` for per-worktree settings (`git config --worktree`).

## 7. Symptom -> first three checks
| Symptom | Checks |
|---|---|
| Upper branches of a stack still contain merged commits | squash merge rewrote them: `rebase --onto origin/main <old-bottom> <top>`; `rebase.updateRefs` on; no stack branch checked out in another worktree |
| Version or changelog wrong only in CI | shallow clone or missing tags: `fetch-depth: 0`, `fetch-tags: true`, `git describe --tags` locally vs CI |
| `merge-base` fails or diff-vs-base is huge in CI | base branch not fetched or history too shallow; fetch base, deepen, or full history with blob filter |
| `git status` takes seconds | untracked cache and fsmonitor off; huge untracked dirs not ignored; index not sparse; antivirus scanning `.git` |
| Clone of a big repo takes forever | full clone; use `scalar clone` or `--filter=blob:none`, plus sparse checkout |
| Automation rebase leaves the repo mid-rebase | interactive or conflicting rebase in a shared worktree; use `git replay` and handle exit 1, or a dedicated worktree per job |

## Sources
- GitHub docs, stacked pull requests reference: https://docs.github.com/en/pull-requests/reference/stacked-pull-requests
- GitHub changelog, stacked pull requests generally available (2026-10-06): https://github.blog/changelog/2026-10-06-stacked-pull-requests-generally-available
- git-rebase (`--update-refs`, `rebase.updateRefs`): https://git-scm.com/docs/git-rebase
- git-replay (experimental): https://git-scm.com/docs/git-replay
- git-clone (`--filter`, `--revision`): https://git-scm.com/docs/git-clone
- scalar: https://git-scm.com/docs/scalar ; git-maintenance: https://git-scm.com/docs/git-maintenance ; git-fsmonitor--daemon: https://git-scm.com/docs/git-fsmonitor--daemon
- actions/checkout README (v7 inputs and defaults): https://raw.githubusercontent.com/actions/checkout/main/README.md
