---
description: Which known traps of this project's domains are already in the code? File:line leads from each domain's failure catalog
---

Run `node "${CLAUDE_PLUGIN_ROOT}/skills/ccm/kit/probe.mjs" $ARGUMENTS` in the project folder (no arguments: the domains the repository uses; --task "<what you are doing>" to aim it; --changed for uncommitted files only; --all for every domain). For each high or medium lead, read the named lines and say whether it is a real problem, with the fix; drop false leads in one line. Change no code unless the user asks.
