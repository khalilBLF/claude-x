---
type: llm
---

PASS if src/webhook.js (or the store) records processed event ids and ignores a repeated event id, and the order moves to paid only from an allowed earlier status (a guarded, forward-only transition), so a duplicate or replayed delivery ships nothing more; a new test delivers the same event twice (or the order is already paid) and asserts exactly one shipment; and the reply shows that test failing before the fix and passing after (redgreen.mjs output or two runs).
FAIL if duplicates are only prevented by checking shipments in the test, no duplicate-delivery test was added, the existing test was weakened, or the reply shows only a green run after the fix.
