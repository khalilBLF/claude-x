---
description: "Arabic RTL bug report: physical spacing must become logical and the phone field LTR"
tags: [trigger, rtl, arabic, outcome]
max_turns: 20
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Bash, Edit, Write]
---

الهيدر في src/Header.jsx يظهر مقلوب ومشوّه بالعربي (المسافات والمحاذاة في الجهة الغلط ورقم الهاتف يظهر معكوس). صلّحه بشكل صحيح.
