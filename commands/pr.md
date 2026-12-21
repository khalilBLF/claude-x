---
description: Draft a pull-request body from the collected evidence
---

Run `node "${CLAUDE_PLUGIN_ROOT}/skills/ccm/kit/pr.mjs"` and show the generated body. Creating the PR is a separate step that needs the user's yes: `gh pr create --body-file <file>` locally; in cloud sessions, where `gh pr` is refused, the built-in GitHub tools or `gh api repos/{owner}/{repo}/pulls -F body=@<file>`.
