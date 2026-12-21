---
description: "Tests pass but are weak: find what they miss with mutants on the changed lines and strengthen them, without touching the code"
tags: [trigger, testing, outcome]
max_turns: 30
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Bash, Edit, Write]
---

I just wrote src/shipping.js and its tests pass. Are the tests actually good enough to catch bugs in it? Make them strong, but don't change the shipping code itself.
