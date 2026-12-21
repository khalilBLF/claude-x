---
description: Re-prove the project now: gate, every verified feature, smoke with browser
---

In the project folder run, in order: `node "${CLAUDE_PLUGIN_ROOT}/skills/ccm/kit/gate.mjs" --fast`, `node "${CLAUDE_PLUGIN_ROOT}/skills/ccm/kit/feat.mjs" verify --passed` (skip if there is no features.json), `node "${CLAUDE_PLUGIN_ROOT}/skills/ccm/kit/smoke.mjs" --browser`. Report each as PASS, FAIL or NOT_RUN(reason); NOT_RUN is never a pass. Do not edit code unless the user asks.
