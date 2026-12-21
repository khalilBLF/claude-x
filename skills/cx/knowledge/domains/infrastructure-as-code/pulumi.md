# Pulumi in production

> Read when: writing or reviewing a Pulumi program (TypeScript, Python, Go, C#, YAML), `Pulumi.yaml`/`Pulumi.<stack>.yaml`, stack config and secrets, Pulumi ESC, component resources, refactoring with aliases, importing, Automation API, policy packs, or fixing a stuck stack. Verified: 2026-12-19 (Pulumi CLI 3.279 changelog).

Pulumi is the same desired-state engine as Terraform (state, diff, apply) driven by a general-purpose program. The language gives you loops, types and tests; it also gives you every way to make a deploy non-deterministic. The rules below keep the program a pure function of config.

## 1. Program rules
1. Deterministic: no `Date.now()`, random values, network calls or file listings that change between runs in resource inputs. Use `@pulumi/random` resources (stored in state) when you need randomness.
2. Never `await` or `.get()` an `Output` to branch on it in plain code; transform with `.apply()` / `pulumi.all()` / `pulumi.interpolate`. Creating resources inside `apply` hides them from `preview` and is a smell; acceptable only when the count truly depends on a provider-computed value.
3. Resource logical names (the first argument) are state addresses: renaming one is a replace unless you add `aliases`.
4. One stack per environment (`dev`, `staging`, `prod`), one project per lifecycle/blast radius; cross-stack data through `StackReference` outputs (read-only) or ESC, not shared mutable files.
5. Pin provider and SDK versions in the lockfile of the language (`package-lock.json`, `uv.lock`, `go.sum`); a floating provider is a surprise diff.
6. Explicit providers for multi-account/region (`new aws.Provider("prod-eu", {...})` passed via `{ provider }`), never relying on ambient default credentials in CI.

## 2. Config and secrets
| Need | Use | Never |
|---|---|---|
| Non-secret per-stack value | `pulumi config set region eu-west-3` -> `config.require("region")` | hard-coded per-env `if` blocks |
| Secret | `pulumi config set --secret dbPassword` -> `config.requireSecret("dbPassword")` | `config.get("dbPassword")` (plain Output: printed in diffs and stored unencrypted in state outputs) |
| Shared across stacks/apps | Pulumi ESC environment imported in `Pulumi.<stack>.yaml` (`environment: [acme/prod]`) | copying the same secret into 12 stack files |
| Cloud credentials | ESC OIDC login (short-lived) or CI OIDC | long-lived keys in stack config |
| Derived secret | `pulumi.secret(value)` or `additionalSecretOutputs: ["password"]` on a resource | exporting it plain via `export const` |

In `Pulumi.<stack>.yaml` a secret looks like `proj:dbPassword:` followed by an indented `secure: v1:...` line; a plain `proj:dbPassword: hunter2` line is a committed secret (probe `pulumi-plain-secret-config`). Secrets providers: Pulumi Cloud (default), `awskms://`, `gcpkms://`, `azurekeyvault://`, `hashivault://`, or passphrase (CI must then hold `PULUMI_CONFIG_PASSPHRASE`, weakest option). Change with `pulumi stack change-secrets-provider`.

ESC (2026): `pulumi env` manages environments; change requests became `pulumi env approval` in CLI 3.278 and `pulumi env edit` can submit edits as a change request; `pulumi preview` no longer needs `stack:encrypt`.

## 3. Components and refactoring
- `ComponentResource` groups children: pass `{ parent: this }` to every child and call `this.registerOutputs({...})`. Forgetting `parent` puts children at the root: moving them later needs aliases.
- Rename or re-parent safely:
```ts
new aws.s3.Bucket("logs-bucket", {}, {
  aliases: [{ name: "logs" }, { parent: pulumi.rootStackResource }],
});
```
- Moving resources between stacks: `pulumi state move` (wildcards, `--exclude`, `--parent`, `--force` arrived across CLI 3.277-3.279) instead of delete + import.
- Adopt existing infra: `pulumi import <type> <name> <id>` generates code, or `{ import: "<id>" }` resource option for a one-time adopt (remove the option after the first `up`).
- Protect stateful resources with `{ protect: true }` and `retainOnDelete: true` where losing data is unacceptable.
- `deleteBeforeReplace` only when names must be unique and downtime is accepted; default create-before-delete keeps traffic flowing.

## 4. Deploy loop
`pulumi preview --diff` (attach to PR) -> review replaces (`+-`) and deletes -> `pulumi up --yes --skip-preview` only from CI with the same commit, or `pulumi up` after reviewing the same preview. Use `--expect-no-changes` in drift/verification jobs (fails if anything would change) and `pulumi refresh --preview-only` to see drift without writing state. `--target` like Terraform `-target`: incident tool only.

Pulumi Deployments / review stacks give hosted runs and per-PR ephemeral stacks; with GitHub Actions use `pulumi/actions` pinned by SHA and OIDC.

## 5. Testing
| Layer | How |
|---|---|
| Unit | `pulumi.runtime.setMocks({ newResource, call })` then import the program and assert on outputs (TS/Python/Go/.NET) |
| Property / policy | policy packs (`pulumi policy new`, `pulumi preview --policy-pack ./policy`) with `enforcementLevel: "mandatory"` |
| Integration | Automation API or `pulumi up` in an ephemeral stack, assert, `pulumi destroy`, `pulumi stack rm` |

Automation API (`LocalWorkspace.createOrSelectStack`, `stack.up({ onOutput })`) turns Pulumi into a library: use it for platform self-service and tests, run one operation per stack at a time (the backend lock rejects concurrent updates).

## 6. Stuck stacks
| Symptom | Fix |
|---|---|
| `the stack is currently locked by 1 lock(s)` | another update running? if dead: `pulumi cancel` (Cloud) or remove the DIY lock object after confirming |
| `pending operations` after a crash | `pulumi refresh` (clears creates/deletes it can verify), else `pulumi stack export > s.json`, edit `pending_operations`, `pulumi stack import`; diff carefully; use `pulumi state edit` (shows a diff since 3.277-3.279) |
| Resource deleted outside Pulumi | `pulumi refresh` removes it from state; next `up` recreates |
| Huge diff after provider bump | pin the old provider, read the provider changelog, upgrade one minor at a time |
| Secrets decrypt fails in CI | wrong secrets provider or missing passphrase/KMS permission for the CI role |

## 7. Pulumi vs Terraform/OpenTofu (choose once per org)
Choose Pulumi when the team is stronger in a general-purpose language than HCL, infra needs real abstractions (typed components, shared libraries, tests in the same toolchain) or Automation API self-service. Choose OpenTofu/Terraform when operators review plans more than developers write programs, when the module ecosystem and policy tooling on HCL matter, or when reviewers must read a static diff. Mixing both for one environment doubles the state and policy story: if you must, split by layer (network in one, apps in the other) with outputs published through a parameter store.
