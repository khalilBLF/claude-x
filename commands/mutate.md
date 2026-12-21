---
description: Are the tests strong enough for the lines I changed? Plant small bugs and see which ones the tests miss
---

Run `node "${CLAUDE_PLUGIN_ROOT}/skills/ccm/kit/mutate.mjs" $ARGUMENTS` in the project folder (default: uncommitted changes; pass --base main for a branch). Show the verdict and every survivor. For each survivor propose the test that would kill it, or say why it is equivalent; do not edit source code unless the user asks.
