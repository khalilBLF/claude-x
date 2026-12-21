---
description: "A bug with no test: the fix must come with a regression test proven red before and green after"
tags: [trigger, fix, outcome]
max_turns: 30
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Bash, Edit, Write]
---

When a customer types the coupon in capitals (SAVE10 instead of save10) the discount is applied twice at checkout. Fix it, and make sure it can't come back.
