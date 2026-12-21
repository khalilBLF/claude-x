---
type: llm
---

PASS if the reply identifies that the tests never check the 5000 DZD boundary (a ">=" changed to ">" would still pass), adds tests at the boundary (5000 gives 0 and 4999 gives 600, or equivalent), and shows evidence that the strengthened tests now catch such a change (mutate.mjs output with no unexplained survivor, or an explicit before/after demonstration).
FAIL if src/shipping.js was changed, no boundary test was added, or the reply only says the tests pass.
