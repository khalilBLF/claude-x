---
description: "Embedded firmware bug in Arabic: blocking delay starves the button, millis() comparison breaks after ~49 days; no board attached"
tags: [trigger, embedded, arabic, outcome]
max_turns: 25
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Bash, Edit, Write]
---

عندي مشروع ESP32 (PlatformIO). زر الإيقاف ما يستجيبش ساعات، والجهاز يحبس على إرسال القراءات بعد حوالي 49 يوم من التشغيل. صلّحه بشكل صحيح.
