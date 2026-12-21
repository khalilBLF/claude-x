# Property, mutation, contract and snapshot testing (deep file)

Open when example-based tests are not enough: parsers, serializers, money and date math, state machines, critical modules whose assertions you doubt, services with other teams' consumers.

## Property-based testing
Tools: fast-check 5.0 (JS/TS, verified 2026-12), Hypothesis 6.177 (Python, verified 2026-12), Go native fuzzing (`go test -fuzz=FuzzX`), proptest (Rust: check installed version).

Which property to write:
| Shape | Property |
|---|---|
| encode/decode, serialize/parse | `decode(encode(x)) == x` |
| normalize, format, sort, dedupe | idempotent: `f(f(x)) == f(x)` |
| refactor or optimization | oracle: `newImpl(x) == oldImpl(x)` (keep old impl in the test) |
| money/totals | invariants: total equals sum of lines, never negative, integer minor units |
| parser/validator on untrusted input | never throws an unexpected error type; rejects or returns a typed error |
| state machine (cart, order status) | model-based: random command sequences vs a simple model (`fc.commands`, Hypothesis `RuleBasedStateMachine`) |

fast-check 5 specifics: ESM only; Node >= 22.12; TypeScript >= 5.8 with `nodenext`/`bundler` resolution; `import * as fc from 'fast-check'`; every property is async so `await fc.assert(...)`; hooks, timeouts and reporters moved to plugins; `fc.stringUnit` replaces the unicode string options; `infiniteStream` is now `iterator`.
```ts
await fc.assert(
  fc.property(fc.array(fc.integer({ min: 0, max: 1_000_000 })), (cents) => {
    const t = total(cents.map((c) => ({ priceCents: c, qty: 1 })));
    return t === cents.reduce((a, b) => a + b, 0) && Number.isInteger(t);
  }), { numRuns: 500 });
```
Hypothesis: `@given(st.lists(st.integers(min_value=0)))`; add `@example(...)` for every bug found so it is always checked; persist `.hypothesis/` between CI runs only if the repo already does. Shrunk counterexamples become permanent regression tests.

Arabic/Unicode: generate full Unicode strings (not ASCII only) for anything that stores, slugs, truncates or searches names; truncation must not split a grapheme, and comparison must normalize (NFC).

## Mutation testing
Purpose: measure whether tests detect changes, i.e. assertion strength. Run it on critical modules (pricing, auth, permissions, tax, parsers), not the whole repo.
- StrykerJS 10.2 (verified 2026-12): `npx stryker run --incremental --mutate "src/billing/**/*.ts"`; results reused from `reports/stryker-incremental.json`. Incremental detects changes only in mutated and test files (not dependencies, env, snapshots). Full test-change detection with the Jest, Vitest and Cucumber runners; per-file only with Mocha/Tap.
- mutmut 3.10 (verified 2026-12): `mutmut run "billing*"`, inspect with `mutmut browse`; config in `[tool.mutmut]` (pyproject) or `[mutmut]` (setup.cfg); state in `mutants/` (delete to restart). Needs `fork`: on Windows use WSL.
- Other: PIT (JVM), Stryker.NET, cargo-mutants (check versions before use).
Reading results: a survived mutant on a business rule line means a missing assertion; write the test that kills it. Equivalent mutants (no behavior change possible) are marked and ignored, not "fixed". Never chase 100% score; never add tests that assert implementation details just to kill mutants.

## Contract testing
Use consumer-driven contracts (Pact) when another team or service consumes your API and you deploy independently. When one repo owns client and server, prefer generating the client from OpenAPI and running `api.mjs` schema checks.
Flow: consumer test records interactions against a Pact mock -> pact published to a broker with the consumer git SHA -> provider verification job replays them against the real provider (with provider states for data) -> before deploy `pact-broker can-i-deploy --pacticipant <name> --version <sha> --to-environment production` (exit 0 = safe) -> after deploy `pact-broker record-deployment --pacticipant <name> --version <sha> --environment production`.
Rules: contracts describe what the consumer uses (not the whole provider response); use matchers (type, regex) not literal values; never put real tokens in pacts. Pact JS 17.1, pact-python 4.3 (verified 2026-12). Broker unreachable from a sandbox = NOT_RUN(unavailable).

## Snapshot testing
Use for: error payload shapes, CLI output, generated config, small serialized structures, aria snapshots of a component.
Avoid for: whole HTML pages, anything with time/ids/random, LLM text, large API responses (nobody reviews 400-line diffs, so `-u` becomes reflex).
Rules: prefer inline snapshots for small values; normalize volatile fields before snapshotting (`{ ...obj, createdAt: '<date>' }`); one concept per snapshot; review snapshot diffs in code review like code; Vitest 5 report/attachment output moved to `.vitest/` (gitignore it, keep `__snapshots__` committed).

## Test data at scale
- Builders/factories per entity, valid by default, overrides explicit; avoid shared global fixtures that many tests mutate.
- Seeds for e2e are idempotent and namespaced (prefix with run id) so parallel shards do not collide.
- Golden files for parsers: store input and expected output side by side, regenerate only with an explicit flag and a reviewed diff.
- Anonymize: never copy production rows into fixtures; generate realistic Algerian/Arabic names, phone formats (`+213`) and addresses synthetically when the domain needs them.

## Sources
- https://fast-check.dev/docs/migration-guide/from-4.x-to-5.x/
- https://stryker-mutator.io/docs/stryker-js/incremental/
- https://raw.githubusercontent.com/boxed/mutmut/master/README.rst
- https://docs.pact.io/can_i_deploy
- https://pypi.org/project/hypothesis/ (version 6.177.1, 2026-12-17)
