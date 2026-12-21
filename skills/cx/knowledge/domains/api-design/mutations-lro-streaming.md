# Mutations beyond CRUD: PATCH semantics, actions, bulk, long-running operations, QUERY, streaming

> Read when: designing PATCH/partial updates, state transitions (cancel, approve, refund), bulk or batch endpoints, jobs that take more than a few seconds, search endpoints with large filters, or streaming responses (LLM tokens, progress, exports via SSE/JSONL). Verified: 2026-12-19.

MODULE.md covers status codes, errors, pagination and idempotency. This file covers the shapes where good APIs most often go wrong after v1.

## 1. PATCH: pick one format and say it in the Content-Type
| Format | Media type | Semantics | Use when |
|---|---|---|---|
| JSON Merge Patch (RFC 7396) | `application/merge-patch+json` | Send the changed members; `null` **removes** the member; arrays are replaced whole | Simple objects edited by forms; most public APIs |
| JSON Patch (RFC 6902) | `application/json-patch+json` | Ordered ops `add/remove/replace/move/copy/test` on JSON Pointers; atomic: all or nothing | Editing inside arrays, conditional edits (`test` op as a precondition) |
| Field mask (`update_mask`, AIP-134) | JSON body + `updateMask=a,b.c` | Only listed paths change; omitted mask = all populated fields; `*` = full replace (like PUT, risky when fields are added later) | gRPC/protobuf APIs where absent and default are indistinguishable |
Traps:
- Merge patch cannot set a field to JSON `null` (null means delete). If "explicitly null" is a real value, model it differently or use JSON Patch.
- Merge patch on arrays replaces them: two clients adding tags concurrently lose one. Use sub-resources (`POST /items/{id}/tags`) or JSON Patch + `If-Match`.
- Validate the **result** against the full resource schema, not only the patch document, then apply authorization per changed property (BOPLA): the patch may touch `role` or `ownerId`.
- `PUT` replaces the whole resource: a client built against an older schema silently erases fields it does not know. Prefer PATCH for public APIs, or reject PUT bodies that omit known fields.

## 2. State transitions are actions, not field writes
`PATCH /orders/123 {"status": "cancelled"}` lets clients jump to any state and hides side effects (refund, stock release, email). Model transitions explicitly:
- `POST /v1/orders/123/cancel` (or Google AIP-136 custom method `POST /v1/orders/123:cancel`) with a body for the reason; returns the updated resource.
- Server checks the transition table (`pending -> cancelled` allowed, `shipped -> cancelled` 409 with a problem `type` naming the current state).
- Make the action idempotent: cancelling a cancelled order returns 200 with the same resource, not 409; value-moving actions (refund) also take `Idempotency-Key`.
- Status stays read-only in the resource schema (`readOnly: true` in OpenAPI) so codegen clients cannot send it.

## 3. Bulk and batch
| Question | Decision |
|---|---|
| All-or-nothing or per item? | Decide and document. Atomic: one transaction, 4xx for the whole request on any bad item. Per item: always 200 with a result per input in the same order |
| Per-item result shape | `{ "results": [ { "index": 0, "status": 201, "data": {...} }, { "index": 1, "status": 422, "error": { problem } } ] }`; never only a count of failures |
| Size limit | Hard max items per call (e.g. 100-1000) and max body size; 413 or 422 above it |
| Retries | One `Idempotency-Key` for the batch; per-item client ids (`client_ref`) so the client can match results and retry only failures |
| Over the sync limit | 202 + operation (section 4) and per-item results in the operation result |
Avoid HTTP 207 Multi-Status: it is WebDAV-specific and many clients treat any 2xx as full success.

## 4. Long-running operations (LRO)
Rule of thumb from Google AIP-151: anything that may take more than about 10 seconds returns an operation instead of the result.
```
POST /v1/exports            -> 202 Accepted, Location: /v1/operations/op_9f2
GET  /v1/operations/op_9f2  -> { "name": "op_9f2", "done": false, "metadata": { "progress": 0.4 } }
GET  /v1/operations/op_9f2  -> { "name": "op_9f2", "done": true, "response": { "url": "..." } }
                               or { ..., "done": true, "error": { problem details } }
```
- Errors that prevent the start are normal errors on the POST (400/403/409); failures during execution go in the operation's `error`.
- One generic operations resource for the whole API (list, get, cancel, optionally wait); do not invent a new status endpoint per feature.
- Return `Retry-After` on the 202 and on unfinished GETs so clients poll at a sane rate; offer a webhook for completion when clients are servers.
- Operations expire (AIP-151 suggests around 30 days); document it. Cancellation is best-effort: `done` may still end with a response.
- Make the start idempotent (Idempotency-Key) or a retried POST starts two exports.

## 5. Searches with big filters: the QUERY method
RFC 10008 (June 2026, Proposed Standard) defines `QUERY`: like GET it is safe and idempotent (retryable, cacheable keyed on the body), but the query travels in the request body, so no URL length limits and no filters leaking into logs. A server can advertise accepted query formats with the `Accept-Query` response header.
- Use it for complex search/filter bodies that today are `POST /search` (which is neither safe nor cacheable to intermediaries).
- Adoption check before using: your framework router, gateway/WAF, CDN cache, OpenAPI tooling (OpenAPI 3.2 has a `query` operation; 3.1 needs `x-` extensions) and client SDKs must pass an unknown method. Many proxies still reject it: keep a `POST /search` fallback for now.

## 6. Streaming responses
| Need | Format | Notes |
|---|---|---|
| Server -> browser events, token streams, progress | SSE `text/event-stream` | Text frames `data:`; `id:` lets the client resume with `Last-Event-ID`; `retry:` sets reconnect delay. Native `EventSource` is GET-only with no custom headers, so authenticated LLM streams usually use `fetch` + a stream parser |
| Server -> server record streams, exports | JSON Lines (`application/jsonl`) or `application/json-seq` | One complete JSON value per line; a consumer can process before the end; OpenAPI 3.2 `itemSchema` documents the item type |
| Bidirectional, low latency | WebSocket / WebTransport | Needs its own auth, backpressure and reconnect protocol (`../realtime-networking/MODULE.md`) |
Rules for SSE and JSONL in production:
- Send a heartbeat (an SSE comment line `:` or an empty event) more often than the shortest idle timeout on the path (proxies and LBs often cut after 30-60 s of silence).
- Disable proxy buffering for the route (nginx `X-Accel-Buffering: no`) and do not let compression middleware buffer the stream.
- Errors after the first byte cannot change the status code: define an in-band terminal event (`event: error` with a problem body, and a final `event: done`) so clients can tell "finished" from "connection dropped".
- Give events ids and make resume real (replay from the id or say it cannot), or clients silently lose the middle of a response on reconnect.
- Bound stream lifetime and concurrent streams per principal (API4 resource consumption); abort upstream work (model calls) when the client disconnects.

## 7. Review questions for any new mutation
1. What happens if this exact request is sent twice? (idempotent by design or by key)
2. What happens if two clients send different versions concurrently? (`If-Match`/version)
3. Which properties may this caller change? (per-property authorization on the result)
4. Can it exceed 10 s or a request size limit at 10x today's data? (LRO, bulk limits)
5. Which side effects fire (emails, payments, webhooks), and are they in the outbox, not in the request path?

## Sources
- RFC 7396 JSON Merge Patch: https://www.rfc-editor.org/rfc/rfc7396
- RFC 6902 JSON Patch: https://www.rfc-editor.org/rfc/rfc6902
- RFC 10008 The HTTP QUERY Method (record read 2026-12-19): https://ftp.ripe.net/rfc/rfc10008.json ; draft history: https://datatracker.ietf.org/doc/draft-ietf-httpbis-safe-method-w-body/
- Google AIP-151 Long-running operations (CC-BY-4.0, ideas adapted): https://google.aip.dev/151
- Google AIP-136 Custom methods and AIP-134 Update (CC-BY-4.0, ideas adapted): https://google.aip.dev/136 ; https://google.aip.dev/134
- OpenAPI 3.1 to 3.2 upgrade notes (QUERY, itemSchema): https://learn.openapis.org/upgrading/v3.1-to-v3.2.html
