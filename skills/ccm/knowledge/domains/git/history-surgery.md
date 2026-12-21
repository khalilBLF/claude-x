# History surgery: undo, move, split, review rewrites

> Read when: "undo that", "I committed to the wrong branch", split or reorder commits, undo a merge, cherry-pick a fix to a release branch, rebase a stacked branch, find when a line or bug appeared, review what a force push changed, make blame skip a formatting commit. Every recipe here is for a non-interactive agent. Verified: 2026-12-19.

`MODULE.md` rules 1-3 apply to everything below: safety ref first (`git branch backup/<name>`), explicit yes before anything that moves a pushed branch, `--force-with-lease --force-if-includes` only on your own branch.

## 1. Undo table: situation -> command -> safe on a shared branch?
| Situation | Command | Shared branch? |
|---|---|---|
| Last commit message wrong, not pushed | `git commit --amend -m "..."` | no (rewrites) |
| Forgot a file in the last commit, not pushed | `git add f && git commit --amend --no-edit` | no |
| Undo last commit, keep changes staged | `git reset --soft HEAD~1` | no |
| Undo last commit, keep changes unstaged | `git reset HEAD~1` (mixed) | no |
| Unstage a file | `git restore --staged f` | yes (index only) |
| Discard edits to one file (asks first: unrecoverable) | `git restore f` | yes (working tree) |
| Restore a file as it was in another commit | `git restore --source=<sha> -- f` | yes, as a new change |
| Undo a pushed commit | `git revert <sha>` | yes |
| Undo a pushed merge | `git revert -m 1 <merge-sha>` (see section 3) | yes, with a trap |
| Recover after a bad reset/rebase | `git reflog`, then `git branch rescue <sha>` | yes |

`-m 1` means "keep the first parent" (the branch you merged into); check `git log -1 --format=%P <merge>` if unsure which parent is which.

## 2. Moving commits
**Committed on `main` instead of a branch (not pushed):**
```sh
git branch feature/x            # new branch keeps the commits
git reset --keep origin/main    # main back to the remote; --keep refuses if it would lose local edits
git switch feature/x
```
**Commits on the wrong feature branch:** `git rebase --onto <new-base> <old-base> <branch>` replays only the commits after `<old-base>`. Typical: a branch started from `feature/a` that should start from `main`: `git rebase --onto origin/main feature/a feature/b`.

**One fix to a release branch:** `git switch release/2.3 && git cherry-pick -x <sha>` (`-x` records the source commit in the message). For a range: `git cherry-pick -x A^..B`. Cherry-picked commits get new SHAs: merging the branches later may conflict on the same lines; that is expected.

**Stacked branches** (b2 built on b1): after changing b1, `git rebase --update-refs origin/main` run from the top branch rebases the whole stack and moves every branch pointer in it (Git 2.38+). Push each branch with `--force-with-lease`.

## 3. The revert-a-merge trap
Reverting a merge removes its changes but Git still records the branch as merged. If the branch is fixed with new commits and merged again, only the new commits come in; the reverted work stays out and nobody gets a conflict to warn them. Before re-merging, revert the revert (`git revert <revert-sha>`), then merge. If the branch was rebuilt from scratch instead (new commits), a plain merge is right. Write which case applies in the PR.

## 4. Splitting, reordering, squashing without an editor
- Fixups: `git commit --fixup=<sha>` (or `--fixup=amend:<sha>` to also reword), then `GIT_SEQUENCE_EDITOR=true git rebase -i --autosquash origin/main`.
- Split the last commit: `git reset HEAD~1`, then stage and commit pieces with explicit paths (`git add path/a && git commit -m ...`). For hunks inside one file without `add -p`: write the partial version, commit, then restore the rest.
- Split an older commit: `GIT_SEQUENCE_EDITOR="sed -i 's/^pick <short-sha>/edit <short-sha>/'" git rebase -i <sha>^`, then split as above and `git rebase --continue`.
- Reorder or drop: generate the todo list with `GIT_SEQUENCE_EDITOR` and a `sed`/script that edits it; verify with `git log --oneline` before pushing.
- Squash everything on a branch into one commit: `git reset --soft $(git merge-base HEAD origin/main) && git commit -m "..."`.
- Git 2.54+ (`git history`, experimental): edit history without a rebase or a todo list. `git add -p ... && git history fixup <sha>` folds the staged changes into an older commit (no editor; message and author kept); `git history drop <sha>` (2.56) removes one commit; `git history reword <sha>` (opens the editor: set `GIT_EDITOR` to a script in agents); `git history split <sha> -- <paths>` (interactive). Descendant branches are rewritten too (`--update-refs=branches`, the default; `head` limits it to HEAD), `--dry-run` previews. Limits: no merges in the rewritten range, aborts instead of producing conflicts, does not run hooks. Check `git --version` first and make a backup ref as for any rewrite.
- Housekeeping (2.56): `git branch --delete-merged --dry-run 'origin/*' 'topic-*'` previews bulk deletion of merged branches selected by upstream or name pattern; branches checked out in a worktree or with a missing upstream are skipped, and `branch.<name>.deleteMerged=false` protects one.

## 5. Reviewing a rewrite
- `git range-diff origin/main@{1}..branch@{1} origin/main..branch` or the short form `git range-diff <old-tip>...<new-tip>`: shows what changed between two versions of a series, commit by commit. Use it before force-pushing and when re-reviewing a PR that was force-pushed.
- Before any force push: `git log --oneline origin/<branch>..<branch>` (what you add) and `git log --oneline <branch>..origin/<branch>` (what you would delete: must be empty or intended).

## 6. Archaeology: when did this appear?
| Question | Command |
|---|---|
| Which commit added or removed this string? | `git log -S'needle' --oneline -- path` (pickaxe: count of occurrences changed) |
| Which commits touched lines matching a regex? | `git log -G'regex' --oneline` |
| History of one function | `git log -L :funcName:path/file.ts` |
| Who changed this line, ignoring moves and whitespace | `git blame -w -C -C -M path` |
| Blame without the big formatting commit | list its SHA in `.git-blame-ignore-revs`, then `git config blame.ignoreRevsFile .git-blame-ignore-revs`; GitHub's blame view reads the same file |
| Which tag first contained a commit | `git tag --contains <sha>` / `git describe --contains <sha>` |
| Was this commit merged into main? | `git branch -r --contains <sha>` or `git merge-base --is-ancestor <sha> origin/main && echo yes` |
| Find a lost stash | `git fsck --unreachable | grep commit` then `git show <sha>` |

Shallow clones answer these questions wrongly: check `git rev-parse --is-shallow-repository` first.

## 7. Conflict scenarios beyond text
| Conflict | What it means | Resolution |
|---|---|---|
| modify/delete | one side edited a file the other deleted | decide if the edit moves elsewhere; `git rm f` or `git add f` explicitly |
| rename/rename or rename + edit | both sides moved or one moved and one edited | keep one name; port the edit by hand; check imports |
| binary file | no merge possible | `git checkout --ours f` or `--theirs f` for that one file, regenerate if it is a build output |
| lockfile | both sides changed dependencies | take main's lockfile, re-run the install with the branch's manifest |
| generated code / snapshots | both sides regenerated | regenerate after resolving the sources |
| submodule pointer | both sides moved the submodule | pick the commit that contains both changes (often the newer), verify the build |

After any conflict resolution: `git diff --check`, grep for markers, run the tests of every touched file.

## 8. Hooks and attributes that prevent repeat accidents
- `.gitattributes`: `* text=auto eol=lf` for consistent line endings; `*.png binary`; `package-lock.json merge=ours` is a trap (it silently drops the other side's dependency changes): regenerate instead.
- Versioned hooks (lefthook, husky, pre-commit): block commits with conflict markers, secrets and files over a size limit; keep them under a few seconds or people bypass them.
- Server-side protection (rulesets) is the only enforcement that cannot be skipped locally: required reviews, status checks, no force push on `main`.

## Sources
- Git howto, revert a faulty merge: https://github.com/git/git/blob/HEAD/Documentation/howto/revert-a-faulty-merge.adoc
- Git reference (rebase, range-diff, cherry-pick, log, blame): https://git-scm.com/docs
- git-history (2.54+, experimental): https://git-scm.com/docs/git-history ; Git 2.56 highlights: https://github.blog/open-source/git/highlights-from-git-2-56/
- GitHub changelog, ignore commits in the blame view: https://github.blog/changelog/2022-03-23-ignore-commits-in-the-blame-view-beta/
