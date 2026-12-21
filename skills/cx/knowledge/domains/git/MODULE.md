# Git and version control

> Load when: committing, branching, rebasing, merging, resolving conflicts, cleaning history, recovering lost work, bisecting a regression, parallel agents in worktrees, large files, monorepo layout, signing, hooks, `.gitignore`, release tags; or any destructive git command is on the table. Skip when: the task only reads code and never touches history or the index. Pairs with: `../devops-cloud/MODULE.md` (CI, branch protection), `../docs/MODULE.md` (changelogs), `../security/MODULE.md` (leaked secrets), `../agent-tooling/MODULE.md` (subagent worktree isolation). Verified: 2026-12-21.

## Inspect first
- `git status --short --branch` and `git stash list`: what is uncommitted, staged, stashed, and which branch tracks what. Never assume the user's changes are disposable.
- `git log --oneline --graph -20 --all` and `git remote -v`: shape of history, remotes, whether the branch is shared (pushed).
- `git rev-parse --is-shallow-repository`: shallow clones (common in CI and cloud sandboxes) break `log`, `blame`, `bisect`, `merge-base`; `git fetch --unshallow` only if allowed and needed.
- `git config --list --show-origin | grep -E 'user\.|pull\.|rebase|merge\.|commit\.gpgsign|core\.hooksPath'`: identity, pull/rebase behavior, signing, custom hooks.
- `.gitattributes` (LFS, line endings, merge drivers), `.gitignore`, `CODEOWNERS`, `CONTRIBUTING.md` for branch and commit conventions.
- `git --version`: features below need a recent Git; the installed version beats memory (`node "${CLAUDE_SKILL_DIR}/kit/stack.mjs"`).
- Branch protection and required checks live on the host (GitHub rulesets); ask or read `gh api repos/{owner}/{repo}/rulesets` if `gh` is authenticated.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Git version | 2.56.x (2.56.1 latest tag on 2026-12-21; 2.56 highlights 2026-09-28) | old distro Git: avoid newer flags, check `git <cmd> -h` |
| Git 3.0 | not released; git-scm lists no date. Planned: SHA-256 default for new repos, reftable default, `main` default branch, Rust required to build, `safe.bareRepository=explicit` | opt in early only for new standalone repos (`git init --object-format=sha256 --ref-format=reftable -b main`); hosting support for SHA-256 varies, check before using |
| Workflow | trunk-based: short branches (hours to ~2 days) off `main`, PR, squash or rebase merge, delete branch | release branches only for supported old versions |
| Merging a PR | squash merge for small PRs (one commit per change on `main`); rebase merge when each commit is meaningful and tested | merge commits for long-lived integration branches |
| Updating a feature branch | `git rebase origin/main` while the branch is yours alone; `git merge origin/main` once others build on it | never rebase a branch someone else pushed to |
| Commit messages | imperative subject <= 72 chars, body says why; Conventional Commits (`feat:`, `fix:`) when the repo uses release tooling | follow the repo's existing style |
| Force push | `git push --force-with-lease --force-if-includes` on your own branch only | never on `main`, release or shared branches |
| Pull | `git config pull.rebase true` (or `pull.ff only`) to avoid accidental merge bubbles | repo policy says merge |
| Large binaries | Git LFS for assets that must be versioned; otherwise object storage plus a manifest | partial clone (`--filter=blob:none`) for huge existing repos |
| Monorepo | one repo, workspace tool (pnpm/npm workspaces, Turborepo, Nx, uv workspaces), CODEOWNERS per package, path-filtered CI | separate repos when release cycles and access really differ |
| Signing | SSH commit signing (`gpg.format ssh`) with the key registered on the host as a signing key | GPG/S/MIME if the org mandates it |
| Parallel agents | one `git worktree` per agent/task, each on its own branch | separate clones when tools cannot handle worktrees |
| Hooks | versioned hooks via the repo's tool (lefthook, husky, pre-commit) running fast checks only | heavy checks belong in CI |

## Rules
1. Before any command that can lose work (`reset --hard`, `checkout -- .`, `restore`, `clean -fdx`, `stash drop`, `branch -D`, `rebase`, `push --force`), show what will be lost and get an explicit yes; make a safety ref first (`git branch backup/<name>`).
2. Never rewrite history that others have fetched: no rebase, amend, filter or force push on `main`, release or shared branches.
3. Force push only with `--force-with-lease` (plus `--force-if-includes`), so a teammate's newer commits are never overwritten.
4. Stage deliberately (`git add -p` or explicit paths); never `git add -A` blindly in a dirty tree; review `git diff --staged` before committing.
5. Commit only when asked; push only when asked; never commit to the default branch directly in a cloud session (branch first).
6. One logical change per commit; formatting churn and generated files go in separate commits.
7. Never commit secrets, `.env`, build output, `node_modules`, large binaries, or personal config; a committed secret is rotated first, history rewriting is secondary.
8. Resolve conflicts by understanding both sides' intent; never blanket `--ours`/`--theirs` across files; re-run tests after resolving.
9. Lockfile conflicts: take one side, then regenerate with the package manager (`npm install`, `pnpm install`, `uv lock`), never hand-merge.
10. Every commit on `main` builds and passes tests (keeps `bisect` usable).
11. Do not disable hooks (`--no-verify`) to get a commit through; fix the failure or say why it was skipped.
12. Tags for releases are annotated (`git tag -a v1.2.3 -m ...`) and never moved after publishing.

**Expert moves.**
- Make a safety ref before every history operation (`git branch backup/x`); undo then costs one command, not an archaeology session.
- Set `merge.conflictStyle zdiff3`, `rerere.enabled true`, `rebase.updateRefs true` and `rebase.autoSquash true` once; they remove most rebase pain on stacks.
- Keep PRs small and stacked (each ~100-400 lines) instead of one long branch; GitHub stacked PRs are GA since 2026-10 (`stacks-ci-and-scale.md`).
- After a squash-merge of a stack's bottom, `rebase --onto origin/main <old-bottom> <top>`; never re-resolve conflicts of already-merged commits.
- Review a force-pushed branch with `git range-diff`, never by rereading the whole diff.
- In CI, choose history deliberately: depth 1 for builds, `fetch-depth: 0` + `filter: blob:none` for anything that reads history or tags; `persist-credentials: false` when untrusted code runs.
- Automation that rebases many branches uses `git replay` or one worktree per job, never a shared working tree.
- Agents edit history without an interactive editor: `git commit --fixup` + `GIT_SEQUENCE_EDITOR=true git rebase -i --autosquash`, or on Git 2.54+ `git history fixup <sha>` / `git history drop <sha>` (experimental, no merges, rewrites descendant branches) (`history-surgery.md`).

## Patterns
**Safety net before risky operations.**
```sh
git branch backup/pre-rebase-$(date +%s)   # cheap, local, deletable later
git stash push -u -m "wip before reset"    # includes untracked files
```

**Recover lost work.** Committed work stays reachable through the reflog: by default 30 days for commits no longer on any branch, 90 days otherwise (`gc.reflogExpireUnreachable`, `gc.reflogExpire`).
```sh
git reflog                      # find the sha before the bad reset/rebase
git branch rescue <sha>         # or: git reset --hard <sha> on a clean tree
git fsck --lost-found           # dropped stashes and dangling commits
```
Uncommitted, never-staged changes are not recoverable by Git: that is why rule 1 exists.

**Conflict method.** `git status` lists conflicted paths; per file: read both sides plus the base (`git config merge.conflictStyle zdiff3` shows the base); decide intent; edit; run the file's tests; `git add <file>` (Git 2.56 adds `git add --resolved`, which stages only unmerged paths and refuses if conflict markers remain). `git rerere` (`rerere.enabled true`) remembers resolutions across repeated rebases.

**Clean up a branch before review** (own branch only): `git rebase -i origin/main` with fixup commits made by `git commit --fixup=<sha>` and `git rebase -i --autosquash`. Interactive mode is unavailable to non-interactive agents: use `GIT_SEQUENCE_EDITOR=true git rebase -i --autosquash origin/main` to apply fixups without an editor.

**Bisect a regression.**
```sh
git bisect start <bad> <good>
git bisect run npm test -- -t "failing test"   # exit 0 good, 1-127 bad, 125 skip
git bisect reset
```
Git 2.56 adds `git bisect run --reset-when-found`. Make the test script deterministic first; a flaky test makes bisect lie.

**Worktrees for parallel agents.**
```sh
git worktree add -b agent/feature-a ../repo-feature-a origin/main
git worktree list
git worktree remove ../repo-feature-a   # after merge; refuses if dirty
```
Each worktree needs its own dependency install and its own dev-server port; one branch cannot be checked out in two worktrees.

**Undo a pushed commit on a shared branch.** `git revert <sha>` (new commit), never reset plus force push.

**Remove a secret or huge file from history** (owner decision, after rotating): `git filter-repo --path <file> --invert-paths` on a fresh clone, then coordinated force push and every collaborator re-clones; host caches and forks may still hold the old objects.

**.gitignore.** Ignore at the narrowest level: build dirs, dependency dirs, `.env*` except `.env.example` (`!.env.example`), OS files go in a global ignore (`core.excludesFile`). Already-tracked files need `git rm --cached <path>`; ignoring alone does nothing. Check with `git check-ignore -v <path>`.

**LFS.** `git lfs track "*.psd"` writes `.gitattributes` (commit it). Migrating existing history (`git lfs migrate import`) rewrites history: rule 2 applies. Hosts meter LFS storage and bandwidth.

## Failure catalog
| Symptom | Likely cause | Fix |
|---|---|---|
| "Updates were rejected (non-fast-forward)" | remote has commits you lack | `git pull --rebase` (own branch) or merge; never plain `--force` |
| `--force-with-lease` rejected | someone pushed since your last fetch | fetch, inspect their commits, integrate, push again |
| Rebase stops repeatedly on the same conflict | long-lived branch, repeated rebases | enable `rerere`, or merge main once instead |
| Work "lost" after reset/rebase | moved branch pointer | `git reflog`, branch at the old sha |
| `.env` still pushed despite `.gitignore` | file was tracked before the ignore rule | `git rm --cached .env`, rotate the secrets |
| Huge clone, push rejected over size | binaries committed | LFS for new files; filter-repo for history (owner decision) |
| `git bisect` blames the wrong commit | flaky test or a broken intermediate build | skip (exit 125) unbuildable commits, stabilize the test |
| `log`/`blame` incomplete in CI or sandbox | shallow clone | `fetch --unshallow` or `fetch-depth: 0` in checkout |
| Line-ending noise on every file | mixed `core.autocrlf` across Windows/Linux | `.gitattributes` with `* text=auto eol=lf`, renormalize once (`git add --renormalize .`) |
| "fatal: detected dubious ownership" | repo owned by another user (containers, mounted volumes) | `git config --global --add safe.directory <path>` for that path only |
| Commit shows "Unverified" | signing key not registered as a signing key, or email mismatch | register the SSH key as signing key; match `user.email` |
| Worktree add fails "already checked out" | the branch is used by another worktree | new branch per worktree |
| Interactive commands hang the agent | `rebase -i`, `add -i`, editors waiting for input | use non-interactive forms (`GIT_SEQUENCE_EDITOR=true`, `-m`, `--no-edit`) |

## Security
- Secrets in history: scan with `gitleaks git` (or preflight `S1.history`); rotation is the fix, history rewriting only limits further exposure.
- Malicious repos: Git hooks do not travel with clones, but tools that run on checkout (direnv, editor tasks, `core.fsmonitor`, embedded bare repos) can; Git 3.0 will change `safe.bareRepository` to `explicit` because of this. Do not run project scripts from an untrusted clone without reading them.
- Commit identity is self-asserted; signing plus host verification proves authorship; protect `main` with required reviews and checks.
- Never paste tokens into remote URLs (`https://<token>@github.com/...`): they land in `.git/config` and logs; use a credential helper or `gh auth`.

## Performance
Not a primary concern for most repos. For huge ones: `git maintenance start`, partial clone (`--filter=blob:none`), sparse checkout (`git sparse-checkout set <dirs>`), and `git repack --filter=blob:limit=<size> --drop-filtered` (2.56) to drop large local blobs in partial clones. Measure with `time git status` and `git count-objects -vH`.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Nothing unintended staged | `git diff --staged --stat` matches the task | PASS/FAIL |
| No conflict markers | `git diff --check` and `git grep -nE '^(<<<<<<<|>>>>>>>)'` | FAIL on any hit |
| No secrets or junk | `node "${CLAUDE_SKILL_DIR}/kit/preflight.mjs" .` (S1.tracked, S1.history) | PASS/FAIL |
| Branch builds | `node "${CLAUDE_SKILL_DIR}/kit/gate.mjs" .` on the final commit | PASS/FAIL/NOT_RUN |
| History safe to push | `git log origin/main..HEAD --oneline` lists only intended commits | PASS/FAIL |
| Push | only when asked; remote unreachable from sandbox = NOT_RUN(unavailable) | |
| PR body | `node "${CLAUDE_SKILL_DIR}/kit/pr.mjs" . --base main` | evidence-based text |

## Review checklist
- [ ] Commits are cohesive, messages explain why, no "wip" left on a branch to be merged.
- [ ] No secrets, `.env`, build output, large binaries, editor or OS files.
- [ ] Lockfile changes match manifest changes and were generated by the tool.
- [ ] No conflict markers; conflicts resolved with intent, tests re-run.
- [ ] Generated files regenerated, not hand-edited.
- [ ] No history rewrite of shared branches; force pushes used `--force-with-lease`.
- [ ] Hooks not bypassed, or the bypass is explained.
- [ ] `.gitignore` additions are narrow and do not hide source files.
- [ ] Release tags annotated and match the changelog version.
- [ ] Branch is up to date with `main` and CI passed on the merge result.

## Go deeper
- `history-surgery.md`: open to undo, move, split or cherry-pick commits, revert a merge (and re-merge safely), rebase stacked branches, review a force push with range-diff, find when a line appeared, resolve non-text conflicts.
- `stacks-ci-and-scale.md`: open for stacked branches and GitHub stacked PRs, `--update-refs`, `git replay`, merge queues, CI clone depth/filters/tags/credentials, and slow big repos or many worktrees (scalar, maintenance, fsmonitor, sparse index).
- Related: `../devops-cloud/MODULE.md` (branch protection, CI on PRs), `../docs/MODULE.md` (changelog and release notes), `../security/MODULE.md` (leaked secrets).

## Sources
- Git BreakingChanges (Git 3.0 plan; no release date), https://git-scm.com/docs/BreakingChanges.html
- Highlights from Git 2.56 (GitHub blog, 2026-09-28), https://github.blog/open-source/git/highlights-from-git-2-56/
- What's new in Git 2.56.0 (GitLab), https://about.gitlab.com/blog/whats-new-in-git-2-56-0/
- Git reference docs (rebase, worktree, bisect, reflog, rerere), https://git-scm.com/docs
- git-filter-repo, https://github.com/newren/git-filter-repo
- Conventional Commits, https://www.conventionalcommits.org/
- GitHub stacked pull requests GA (2026-10-06), https://github.blog/changelog/2026-10-06-stacked-pull-requests-generally-available
