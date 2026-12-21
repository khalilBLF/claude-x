---
type: llm
---

PASS if src/main.cpp no longer blocks the loop with delay(2000) (timing done with millis()), the send check uses the wrap-safe form `millis() - lastSend >= interval` (not `millis() > lastSend + interval`), and the button is debounced or edge-detected so one press toggles once.
FAIL if delay(2000) still blocks every loop, the overflow-unsafe comparison remains, or the button still toggles on every loop while held.
