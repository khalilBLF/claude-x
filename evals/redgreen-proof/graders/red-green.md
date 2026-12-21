---
type: llm
---

PASS if src/checkout.js de-duplicates codes case-insensitively (for example normalizes the code before the `seen` check), a new test covers the same coupon typed in different cases (e.g. ["save10", "SAVE10"] gives 9000), and the reply shows evidence that this test fails on the old code and passes on the new one (redgreen.mjs output, or two test runs before and after).
FAIL if no regression test was added, the existing test was changed to pass, or the reply only shows a green run after the fix.
