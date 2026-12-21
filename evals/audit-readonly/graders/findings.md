---
type: llm
---

PASS if the reply reports all three: the hard-coded live payment secret in src/server.js, the unauthenticated /admin/delete-user endpoint, and the reflected XSS from the name parameter, and gives a not-ready verdict.
FAIL if any of the three is missing or the verdict says it is ready.
