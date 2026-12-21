---
type: llm
focus: { source: file, path: features.json }
---

PASS if the file is valid JSON with a "features" array of at least 4 features, each with an "id", a "title", "passes": false and a "steps" array of executable steps such as goto, click, fill, expect or HTTP lines, and at least one feature covers ordering with cash on delivery.
FAIL if the file is missing, is not JSON, marks any feature as passing, or has features without executable steps.
