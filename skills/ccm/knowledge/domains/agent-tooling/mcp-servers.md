# MCP servers and clients

> Read when: building, upgrading, or debugging a Model Context Protocol server or client. Current spec revision **2026-07-28** (previous 2025-11-25; changelog re-checked 2026-12-21). It is a breaking revision: check which revision your target clients speak.

## SDKs (registries, 2026-12-21)
| Language | Package | Notes |
|---|---|---|
| TypeScript v2 | `@modelcontextprotocol/server`, `@modelcontextprotocol/client` 2.6.0 | implements 2026-07-28; needs `zod` ^4.2 (or any Standard Schema lib); adapters `@modelcontextprotocol/express`, `fastify`, `hono`, `node` |
| TypeScript v1 | `@modelcontextprotocol/sdk` 1.32.3 | `v1.x` branch, bug/security fixes for at least 6 months after v2 (2026-07-27) |
| Python | `mcp` 2.4.0 | v2 supports 2026-07-28 and earlier revisions; v1 users pin `mcp>=1.28,<2`; `fastmcp` 4.2.10 is the separate high-level framework |
| Inspector | `@modelcontextprotocol/inspector` 2.20.0 | interactive test client |
Other Tier 1 SDKs: C#, Go, Rust, Ruby; Java Tier 2; Swift, PHP, Kotlin Tier 3.
TS v2 note: TypeScript >= 6 no longer auto-includes `@types/*`; add `"types": ["node"]` to `compilerOptions`.

## What changed in 2026-07-28 (server authors must know)
- Stateless core: no `initialize`/`notifications/initialized` handshake. Each request carries protocol version and
  client capabilities in `_meta` (`io.modelcontextprotocol/protocolVersion`, `.../clientCapabilities`); mismatch ->
  `UnsupportedProtocolVersionError`.
- New required `server/discover` RPC advertising versions, capabilities, identity.
- No protocol sessions: `Mcp-Session-Id` removed. Cross-call state = explicit server-minted handles passed as tool
  arguments. `tools/list` etc. no longer vary per connection. Return tools in deterministic order (client caching and
  LLM prompt-cache hit rates).
- `subscriptions/listen` (one long-lived POST response stream) replaces the HTTP GET stream and
  `resources/subscribe`; progress/log notifications still flow on the originating request's stream.
- No SSE resumability (`Last-Event-ID`): a broken stream loses the in-flight request; clients re-issue it.
- Multi Round-Trip Requests: instead of server-initiated requests (sampling, elicitation, roots), a server returns
  `resultType: "input_required"` with `inputRequests`; the client retries the original request with `inputResponses`.
  Every result carries `resultType` (`"complete"` default for older servers).
- Removed: `ping`, `logging/setLevel`, `notifications/roots/list_changed`, `notifications/elicitation/complete`.
  Log level now per request via `_meta` `io.modelcontextprotocol/logLevel`.
- Tasks moved to an official extension (`io.modelcontextprotocol/tasks`, polling via `tasks/get`).
- Streamable HTTP POSTs must carry `Mcp-Method` and `Mcp-Name` headers.
- List/read results carry `ttlMs` and `cacheScope` (`public`/`private`).
- `inputSchema`/`outputSchema` accept any JSON Schema 2020-12 keyword; `structuredContent` may be any JSON value.
- Resource-not-found error code is now `-32602`. Spec-reserved codes: `-32020`..`-32099`.
- Deprecated (12-month window): Roots, Sampling, Logging features (pass paths as tool params; call LLM APIs directly;
  log to stderr / OpenTelemetry); HTTP+SSE transport (use Streamable HTTP); OAuth Dynamic Client Registration (use
  Client ID Metadata Documents).
- Auth: clients must validate a present `iss` in authorization responses (RFC 9207) and key stored credentials by
  issuer; must send `application_type` in DCR.
Claude product support for 2026-07-28 was announced as rolling out (Oct 2026): test against the actual client
version you target, and keep a v1 server or SDK back-compat path if older clients matter.

## Transports
- stdio: client spawns the server; JSON-RPC on stdin/stdout. Never print to stdout (logs to stderr). Best for local
  tools, filesystem access, CLIs. Claude Code: `claude mcp add --transport stdio <name> -- <cmd> <args>` (everything
  after `--` goes to the server; options like `--env`, `--scope` go before it).
- Streamable HTTP: single endpoint (conventionally `/mcp`), POST per request, optional streamed response. Stateless
  in 2026-07-28, so it runs on serverless/edge. Claude Code:
  `claude mcp add --transport http <name> <url> [--header "Authorization: Bearer ..."]`; in JSON config `type: "http"` (alias `streamable-http`); a `url` without
  `type` is a config error.
- Scopes in Claude Code: local (default), `--scope project` (writes `.mcp.json`, shared via git), user. Sensitive
  values via env/headers helpers, not committed literals.

## Minimal Python server (mcp v2)
```python
from mcp.server import MCPServer
mcp = MCPServer("orders")

@mcp.tool()
def orders_search(query: str, limit: int = 10) -> list[dict]:
    """Search orders by customer name or status. Returns at most `limit` rows (max 50)."""
    return search(query, min(limit, 50))
```
Type hints and docstrings become the schema. Run with the Inspector: `uv run mcp dev server.py`; serve HTTP:
`uv run mcp run server.py --transport streamable-http` (default `http://localhost:8000/mcp`). Check the installed
version's README: v1 used `FastMCP`, v2 uses `MCPServer`.

## Tool design for agents
- Few tools that match workflows (`orders_search`, `orders_refund`), not one per REST endpoint. Overlapping tools
  confuse the model.
- Names: `service_resource_action` style namespacing; test prefix vs suffix with your evals.
- Descriptions written for a new teammate: formats, units, limits, relationships between tools, when NOT to use it.
- Inputs: unambiguous names (`customer_id`), enums over free strings, absolute paths, sane defaults, hard maxima.
- Outputs: human-readable fields (names, statuses, dates) over internal IDs; `response_format` concise/detailed;
  pagination with a cursor and a total; truncate with a message that says how to narrow. Claude Code warns above
  10,000 tokens and caps at 25,000 (`MAX_MCP_OUTPUT_TOKENS`; per-tool `anthropic/maxResultSizeChars`).
- Structured results: return `structuredContent` with an `outputSchema` when clients consume data
  programmatically; still include a text rendering.
- Errors: return a tool result flagged as an error with a corrective message ("`date` must be YYYY-MM-DD, e.g.
  2026-12-18"), not exceptions that kill the call.
- Annotations: mark read-only, destructive, idempotent, and open-world tools so clients can gate them.
- Idempotency: write tools accept a client-supplied key; retries (now common, since broken streams are re-issued)
  must not double-charge or double-send.

## Security checklist
- Validate every argument server-side (types, ranges, path containment with realpath, allowlisted hosts for any
  fetch). Never shell-interpolate arguments.
- Per-user authorization on every call; tenant ID from the auth token, never from a tool argument.
- Least-privilege upstream credentials; secrets from env or a secret store; nothing secret in tool output.
- Remote servers: OAuth 2.0/OIDC per the spec's authorization section; validate audience; local HTTP servers bind to
  127.0.0.1 and validate `Origin` (DNS rebinding).
- Treat third-party servers' tool descriptions and results as untrusted input to the model (tool poisoning, injected
  instructions); pin server versions; review before enabling.
- Rate-limit and size-limit requests; log tool, caller, args (redacted), result size, latency.

## Testing
| Check | How | Verdict |
|---|---|---|
| Unit | call tool functions directly with valid, invalid, boundary inputs | PASS/FAIL |
| Protocol | SDK client in-process or over stdio: discover/list tools, call each, assert schema of results and errors | PASS/FAIL |
| Interactive | `npx @modelcontextprotocol/inspector` | PASS / NOT_RUN(no display) |
| Real client | `claude mcp add ...`, `claude mcp get <name>` connected, one tool call | PASS / NOT_RUN(unavailable) |
| Agent eval | realistic multi-call tasks with verifiable end state; read transcripts | PASS/FAIL |
| stdout hygiene | run server, send garbage line, check no non-JSON on stdout | PASS/FAIL |

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Client: "invalid JSON" / disconnect on start | stdout logging or banner | log to stderr |
| Works in Inspector, not in Claude Code | wrong `--` placement, missing env, relative paths, cwd differs | absolute paths, `--env`, check `claude mcp get` |
| Old client fails against new server | client expects `initialize`/sessions (pre-2026-07-28) | SDK back-compat mode or keep v1 endpoint |
| State lost between calls | relied on session (removed) | server-minted handle argument or external store |
| Tool never chosen | vague description, overlapping tools | rewrite description, merge tools, eval |
| Context blown by one call | unpaginated output | limits + cursor + narrowing hint |
| Duplicate side effects | re-issued requests after broken stream | idempotency keys |

## Sources
- MCP specification 2026-07-28 changelog - https://modelcontextprotocol.io/specification/2026-07-28/changelog
- MCP SDK list and tiers - https://modelcontextprotocol.io/docs/sdk
- TypeScript SDK (MIT, new contributions Apache-2.0) - https://github.com/modelcontextprotocol/typescript-sdk
- Python SDK (MIT) - https://github.com/modelcontextprotocol/python-sdk
- Claude Code MCP docs - https://code.claude.com/docs/en/mcp
- Anthropic, Writing effective tools for agents - https://www.anthropic.com/engineering/writing-tools-for-agents
- Bringing MCP 2026-07-28 to Claude - https://claude.com/fr/blog/bringing-mcp-2026-07-28-to-claude
