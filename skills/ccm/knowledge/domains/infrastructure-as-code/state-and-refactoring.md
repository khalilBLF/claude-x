# State, locking and refactoring

> Read when: choosing or migrating a backend, a lock is stuck, splitting or merging states, renaming/moving resources between modules or states, importing existing infrastructure, switching Terraform -> OpenTofu, drift shows up, or setting up state encryption. Verified: 2026-12-21 (OpenTofu encryption docs, S3 backend docs, Terraform search post).

State is the map from config addresses (`module.api.aws_lb.this`) to real object ids. Almost every scary plan is an address problem, not an infrastructure problem. Fix addresses in code, then let `plan` prove zero real changes.

## 1. Backend decision table
| Situation | Backend | Notes |
|---|---|---|
| AWS, any size | `s3` + `use_lockfile = true` | lock file `<key>.tflock` beside state; IAM needs Get/Put/Delete on it. `dynamodb_table` is deprecated and will be removed: set both during migration, then drop DynamoDB |
| GCP | `gcs` | native locking; enable object versioning |
| Azure | `azurerm` | blob lease locking; OpenTofu 1.12 adds Azure DevOps/Pipelines workload identity |
| Many teams, approvals, drift UI | HCP Terraform, Spacelift, env0, Scalr, or self-hosted Atlantis/Digger | buys run queues per state, RBAC, policy hooks |
| Pulumi | Pulumi Cloud, or S3/GCS/Azure blob DIY backend | DIY must use project-scoped stacks (old layout support removed in CLI 3.275) |

Never: state in git, local state shared over a drive, one bucket readable by every engineer.

## 2. State encryption (OpenTofu)
OpenTofu encrypts state and plan files client-side; Terraform does not (it relies on the backend's server-side encryption).
```hcl
terraform {
  encryption {
    key_provider "aws_kms" "main" {
      kms_key_id = "alias/tofu-state"
      region     = "eu-west-3"
      key_spec   = "AES_256"
    }
    method "aes_gcm" "main" { keys = key_provider.aws_kms.main }
    state {
      method   = method.aes_gcm.main
      enforced = true
    }
    plan {
      method   = method.aes_gcm.main
      enforced = true
    }
  }
}
```
Rollout of an existing unencrypted state (OpenTofu docs order): add `method "unencrypted" "migrate" {}`, the key provider and the `aes_gcm` method, point `state { method = ... }` at `aes_gcm` with a nested `fallback { method = method.unencrypted.migrate }`, run `tofu apply` once (reads plain, writes encrypted), then delete the `fallback` and set `enforced = true`; repeat for `plan {}`. Reads try the fallback; writes always use the primary method. `key_spec` is required for `aws_kms` (`AES_256`); `encrypted_metadata_alias` lets you rename a key provider later without breaking decryption. Losing the key = losing the state: back up key material per your KMS policy. 1.13 adds `encryption_context` for `aws_kms`, `additional_authenticated_data` for `gcp_kms` and `associated_data` for OpenBao.

## 3. Lock incidents
1. Read the lock info (who, operation, when). A CI job still running? Wait or cancel it there.
2. Only when no process holds it: `tofu force-unlock <LOCK_ID>` with the owner present.
3. Then `plan` immediately: a killed apply may have created objects not yet in state ("orphans"). Find them by tag and `import` them.
4. OpenTofu writes `errored.tfstate` on panic (1.13) and Terraform writes it when the final state push fails: push it back (`state push errored.tfstate`) only after comparing serials.

Prevention: one concurrency group per state in CI (queue, never cancel an apply), `-lock-timeout=5m`, no laptop applies to prod.

## 4. Refactoring with config blocks
| Goal | Block | Plan shows |
|---|---|---|
| Rename / move into module | `moved` block (`from`, `to`) | `has moved to` |
| Adopt existing object | `import` block (`to`, `id`; OpenTofu 1.12 also accepts `identity`) | `will be imported` |
| Generate code for imports | `plan -generate-config-out=generated.tf` | review and clean generated HCL |
| Find what is unmanaged (Terraform 1.14+) | `list` blocks in `search.tfquery.hcl` + `terraform query` (emits `resource` and `import` blocks; only some provider resources support listing) | candidates to import, then normal plan |
| Stop managing, keep object | `removed` block (`from`) with `lifecycle` `destroy = false` | `will be removed from state` |
| Inside resource (OpenTofu 1.12) | `lifecycle` `destroy = false` | forget instead of destroy |
| `count` -> `for_each` | one `moved` per index: `aws_x.a[0]` -> `aws_x.a["web"]` | moves only |

Keep `moved` blocks at least until every environment and every consumer of a shared module has applied; for published modules keep them for a major version.

## 5. Splitting a state (no downtime)
1. Create the new root with the same provider versions and backend.
2. Copy the resource blocks into the new root. Add `import` blocks for each object (ids from `state show`).
3. In the old root, replace those resources with `removed { lifecycle { destroy = false } }`.
4. Plan both: old = only "removed from state"; new = only "imported". Apply new first, then old.
5. Replace cross-references with data sources or published outputs (SSM parameters), not `terraform_remote_state` chains.
Merging is the same in reverse. Use `state mv -state-out` only when blocks cannot express it, after `state pull > backup.tfstate`.

## 6. Terraform -> OpenTofu (and back)
- Supported path: same config, `tofu init` (reads the same state). Check the OpenTofu migration guide for your exact Terraform version; state written by a much newer Terraform may carry features OpenTofu lacks.
- Before switching: no HCP-only features (Stacks, Terraform Policy, `cloud {}` block), provider sources resolve from the OpenTofu registry (or mirror), `.terraform.lock.hcl` regenerated with `tofu providers lock`.
- After the first `tofu apply`, treat the switch as one-way for that state unless you tested going back. Do not let some pipelines run `terraform` and others `tofu` on one state.
- Divergence to know: OpenTofu-only `encryption {}`, `lifecycle { enabled }`, `-exclude`, early variable evaluation in backends/modules, `convert`/`assume*` functions (1.13); Terraform-only `-minimal-refresh` (1.17), variables/locals in `required_providers` (1.17), Terraform Policy.

## 7. Drift
- Detect: nightly `plan -refresh-only -detailed-exitcode` per state (exit 2 = drift). Keep plan output private (it includes values).
- Classify: (a) someone clicked in the console -> revert by applying or codify the change; (b) another system owns the attribute (autoscaler desired count, tags from a cost tool) -> `ignore_changes = [that_attribute]` with a comment naming the owner; (c) provider normalisation -> fix the argument form.
- `apply -refresh-only` accepts reality into state without touching infra: use it after (a)/(b) decisions, never blindly.
- Never `ignore_changes = all`: it freezes the resource and hides real incidents.

## 8. Plans that lie, and why
| Plan says | Real cause | Do |
|---|---|---|
| replace on a tag or description | argument is `ForceNew` for that provider | check provider docs; use `create_before_destroy` for zero-downtime replacement where names allow |
| update every run | default vs explicit value, JSON key order, case | normalise with `jsonencode`, lowercase, explicit defaults |
| `(known after apply)` cascade | computed id upstream | accept, or split apply; avoid computed values in `for_each` keys |
| nothing to do, but console differs | resource not managed here | `import` it or document the owner |

## 9. Emergency checklist (state damage)
`state pull > /safe/backup-$(date +%s).tfstate` -> stop all pipelines for that state -> diagnose with `state list`/`state show` -> fix with blocks if possible, CLI surgery otherwise -> `plan` until clean -> restore pipelines. Bucket versioning lets you roll back a bad push; compare `serial` and `lineage` before restoring.
