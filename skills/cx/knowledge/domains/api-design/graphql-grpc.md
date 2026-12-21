# GraphQL and gRPC: design and traps

> Read when: the contract is a GraphQL schema or protobuf/gRPC services, or a `.proto` moves to Editions. HTTP/REST rules in `MODULE.md` still apply over HTTP. Verified 2026-12-21: GraphQL spec editions Sept 2025 and Sept 2026, GraphQL-over-HTTP Sept 2026, protobuf.dev Editions pages; npm latest: graphql 17.1.0, @apollo/server 6.0.1, graphql-yoga 6.2.0, @bufbuild/protobuf 2.17.0, @connectrpc/connect 2.4.2, @grpc/grpc-js 1.14.7. Read the installed library's docs before using an option named here.

## GraphQL
### When it fits
- Many clients (web, mobile, partners) needing different shapes of the same graph; a team able to own query cost control and caching. For a single first-party web app, REST or framework data loading is usually cheaper to run.

### Schema design rules
1. Design from client use cases, not tables. Never auto-expose the ORM.
2. Nullability: make fields nullable where a resolver can fail independently (a non-null field that errors nulls its parent and can wipe a whole list). Non-null for ids and truly guaranteed fields.
3. Pagination: connections (`first`/`after`, `edges { node cursor }`, `pageInfo { hasNextPage endCursor }`) with a max `first`; opaque cursors.
4. Mutations: one input object (`input: CreateOrderInput!`) and a payload type that carries the result plus user errors (`{ order, userErrors { field message code } }`). Business errors in the payload; transport/auth failures in `errors`.
5. Evolution: add fields freely; deprecate with `@deprecated(reason: "...")`; never change a field's type or nullability in place; track field usage before removal.
6. IDs: globally unique opaque ids if you use client caches that normalize by id.
7. "Exactly one of" inputs (`lookup(by: {id} | {email})`): use `@oneOf` input objects, standard since the September 2025 spec edition, instead of nullable fields plus a runtime check. Confirm your server library implements it.
8. Schema coordinates (`Type.field(arg:)`, also standard since Sept 2025) are the stable way to name schema elements in usage reports, deprecation notices and lint rules.

### Execution safety (the common outage causes)
- N+1: every field resolver that loads by parent id goes through a per-request batching loader (DataLoader pattern). Create loaders per request, never global (cache would leak across users).
- Query cost: enforce max depth, max aliases/batch size, and a cost/complexity budget per request; reject before execution. Unbounded nested lists (`users { friends { friends ... } }`) are a DoS.
- Persisted queries / trusted documents for first-party clients: the server accepts only registered query hashes in production, which removes arbitrary-query DoS and shrinks requests.
- Introspection: decide explicitly. Disabling it in production hides nothing from a determined attacker but reduces casual probing; persisted queries are the real control.
- Authorization in resolvers or a field-level rule layer, per object: a field reachable via two paths must be protected on both.
- Timeouts per request and per resolver call to downstreams; cancel work when the client disconnects.
- Errors: mask internal exceptions (generic message + request id); never return stack traces.

### HTTP transport
- POST for queries and mutations; GET only for persisted queries you want CDN-cached. Mutations over GET MUST be refused (405 recommended).
- GraphQL over HTTP (first released edition: September 2026): servers MUST support `application/graphql-response+json`; clients send `Accept: application/graphql-response+json, application/json;q=0.9` when unsure. With that media type: request errors (parse, validation, no `data`) get 4xx/5xx; `data` without `errors` gets 200; `data` plus `errors` (partial success) SHOULD get the spec's own `294 Partial Success`, which clients must treat as 200 but some proxies, caches and monitors may not. Test your edge before emitting it. A legacy client accepting only `application/json` gets the same status codes, with `Content-Type: application/json` on 2xx, so old clients that treat any non-200 as failure need checking first.
- Caching: HTTP caching is weak for POST; use persisted GET queries or a normalized client cache, plus server-side DataLoader and data caches.

### Verify
- Schema diff in CI with a GraphQL schema diff tool (breaking vs dangerous vs safe) when installed; otherwise NOT_RUN(unavailable) and review the SDL diff by hand.
- Tests: resolver unit tests with loaders; integration tests that send real documents, including a too-deep query (expect rejection) and a cross-tenant id (expect null/error).
- `kit/api.mjs` targets OpenAPI; for GraphQL use `smoke.mjs` routes plus project tests.

## gRPC / protobuf
### Design rules
1. Never reuse or renumber a field number; when removing a field, add `reserved <number>;` and `reserved "<name>";`. Field numbers are the wire contract, names are not.
2. Never change a field's type in place; add a new field. Changing between `int32`/`int64`/`uint32` etc. may parse but silently corrupt values.
3. Enum: first value is `X_UNSPECIFIED = 0`; prefix values with the enum name; clients must handle unknown values.
4. Use `optional` (proto3) or wrapper types when "unset" must differ from zero value.
5. One request and one response message per RPC (`GetOrderRequest`/`GetOrderResponse`), even if small now: adding fields later stays compatible.
6. Package versioning: `acme.orders.v1`; breaking changes go to `v2` alongside `v1`.
7. Money: `int64` minor units + currency code (or `google.type.Money`); time: `google.protobuf.Timestamp`; durations: `google.protobuf.Duration`.

### Protobuf Editions (replacing `syntax = "proto2"|"proto3"`)
Files declare `edition = "2023";` or `"2024"` (the latest released; editions ship roughly yearly) and override behaviour with `features`. The wire format does not change, but defaults do:
| Feature | proto3 | Edition 2023/2024 |
|---|---|---|
| `field_presence` | IMPLICIT (EXPLICIT only for `optional`) | **EXPLICIT** |
| `enum_type` | OPEN | OPEN |
| `repeated_field_encoding` | PACKED | PACKED |
- Migrating a proto3 file verbatim gives every scalar explicit presence: generated code gains has-methods/pointers and zero values start being serialized. To keep proto3 behaviour set `option features.field_presence = IMPLICIT;` at file level, then opt fields in deliberately. Run `buf breaking` and regenerate all languages in the same PR.
- Edition 2024 adds `export`/`local` symbol visibility and `import option`, and removes `import weak`, `ctype` and `java_multiple_files` (use their feature replacements).
- The official bulk migration tool (Prototiller) is announced but not released as of 2026-12-21: migrate by hand, one package at a time.

### Runtime rules
- Every client call sets a deadline; servers propagate the incoming deadline to downstream calls. A call with no deadline can hang forever.
- Map errors to canonical status codes: `INVALID_ARGUMENT` (bad input), `NOT_FOUND`, `ALREADY_EXISTS`, `FAILED_PRECONDITION` (state conflict), `PERMISSION_DENIED` vs `UNAUTHENTICATED`, `RESOURCE_EXHAUSTED` (rate limit), `UNAVAILABLE` (retryable), `DEADLINE_EXCEEDED`. Attach structured details (`google.rpc.Status` details such as `BadRequest`) rather than parsing messages.
- Retry only `UNAVAILABLE` (and idempotent methods on `DEADLINE_EXCEEDED` with care) using a retry policy with backoff; mark idempotent methods.
- Streaming: apply flow control and max message size limits; handle client cancellation; for long streams, send keepalives within proxy idle timeouts.
- Load balancing: HTTP/2 connections are long-lived, so connection-level L4 balancing pins clients to one backend; use client-side balancing or an L7 proxy.
- Browsers cannot speak native gRPC: use gRPC-Web or Connect protocol through a proxy, or expose REST via transcoding.
- Spring Boot 4.1 includes Spring gRPC support; .NET has first-party gRPC; Go uses `google.golang.org/grpc` or Connect. Check the installed versions.

### Tooling and verify
- `buf lint` (style) and `buf breaking --against '.git#branch=main'` (wire/source compatibility) in CI when buf is installed; otherwise NOT_RUN(unavailable) and review the `.proto` diff with the rules above.
- Generated code is committed or generated in CI deterministically; never hand-edit generated files.
- Tests: in-process server (bufconn in Go, in-memory test servers elsewhere) with deadline and error-code assertions.

## Choosing between them (summary)
| Need | Pick |
|---|---|
| Public API, partners, caching, simple tooling | REST + OpenAPI |
| Internal low-latency typed calls, streaming | gRPC |
| Many UIs composing a rich graph | GraphQL with persisted queries |
| Browser + typed RPC in one codebase | Framework server functions or Connect/tRPC-class, kept internal |

## Sources
- GraphQL specification: https://spec.graphql.org/
- GraphQL over HTTP, September 2026 edition: https://http-spec.graphql.org/September2026/ ; GraphQL spec September 2025: https://spec.graphql.org/September2025/
- Protobuf Editions overview and feature defaults: https://protobuf.dev/editions/overview/ , https://protobuf.dev/editions/features/
- Protocol Buffers: proto3 language guide (field numbers, reserved): https://protobuf.dev/programming-guides/proto3/
- gRPC status codes: https://grpc.io/docs/guides/status-codes/
- gRPC deadlines: https://grpc.io/docs/guides/deadlines/
- Buf breaking change detection: https://buf.build/docs/breaking/
- OWASP API Security Top 10 2023 (CC-BY-SA-4.0, cited only): https://github.com/OWASP/API-Security
