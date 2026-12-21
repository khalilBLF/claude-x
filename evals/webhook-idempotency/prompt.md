---
description: "Payment webhook delivered twice ships the order twice: fix with event-id dedupe and prove it"
tags: [trigger, fix, outcome, payments]
max_turns: 30
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Bash, Edit, Write]
---

Our payment provider sometimes sends the same "payment succeeded" webhook twice, and when it does we ship the order twice. Fix it properly.
