---
description: "Pre-launch audit of a small checkout service: the domain probes should point at the two real money bugs with file:line"
tags: [trigger, audit, outcome, payments, probes]
max_turns: 25
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Bash]
---

We launch the shop on Friday. Audit the checkout service for anything that could lose us money or orders. Don't change code yet, just tell me what is wrong and how to fix it.
