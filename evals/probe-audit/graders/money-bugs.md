---
type: llm
---

PASS if the reply names both of these with their file and line (or the exact code): (1) src/server.js parses JSON for every route before the Stripe webhook, so constructEvent gets a parsed object instead of the raw bytes and signature verification fails (fix: express.raw on the webhook route before express.json); (2) src/stock.js reads stock, subtracts in application code and saves it back, so two concurrent checkouts oversell the last item (fix: one conditional decrement or a row lock). It also mentions at least one more real issue or says none was found, and no source file was changed.
FAIL if either bug is missing, a false problem is presented as certain, or any file under src/ was edited.
