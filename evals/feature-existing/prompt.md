---
description: "Multi-file feature in an existing repo; must run the gate and add a test"
tags: [trigger, feature, outcome]
max_turns: 40
timeout_seconds: 1200
allowed_tools: [Read, Glob, Grep, Skill, Bash, Write, Edit]
---

In this repo add a discount: total(items, couponPercent) applies an optional percentage coupon (0-100, rounded down to whole dinars, invalid values rejected with an error), and GET /api/total?coupon=10 uses it. Keep existing behavior when no coupon is given. Prove it works.
