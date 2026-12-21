# Modules, tests and policy as code

> Read when: designing or versioning a Terraform/OpenTofu module, writing `tofu test`/`terraform test` files or Terratest, adding OPA/Conftest, Checkov, Trivy, Terraform Policy or Sentinel gates, building a plan-review pipeline, or choosing Atlantis/Digger/TACOS. Verified: 2026-12-21.

## 1. Module design rules that survive years
| Decision | Do | Why |
|---|---|---|
| Granularity | one module = one capability with a lifecycle (a "service network", a "postgres with backups and alarms") | thin wrappers over one resource add a version to maintain and nothing else |
| Inputs | typed objects with `optional(type, default)`; `validation` blocks with messages | callers learn at `plan`, not after a failed apply |
| Outputs | ids, ARNs, names the caller needs; never whole resource objects | whole objects couple callers to provider internals and leak secrets |
| Providers | modules declare `required_providers` with a minimum (`>= 5.40`), never configure providers | root decides provider config, aliases and pins |
| Nesting | at most 2 levels of module calls | deep trees make `moved` paths and plans unreadable |
| Flags | prefer separate modules over `create_x = true` toggles; use `lifecycle { enabled }` (OpenTofu) or `count = var.x ? 1 : 0` for true 0/1 | toggle soup hides which combinations are tested |
| Names | derive from a `name`/`context` input; let the caller pass tags | consistent naming makes import and drift triage possible |
| Breaking change | semver major + `moved` blocks shipped inside the module | callers upgrade without destroy |

Publishing: tag `vX.Y.Z`; private registry, OCI registry (OpenTofu supports provider and module installs from OCI, with per-repository credentials in 1.13), or git with `?ref=vX.Y.Z`. Consumers pin; Renovate/Dependabot bump with the plan diff in the PR.

## 2. Tests: what each layer catches
| Layer | Tool | Catches | Cost |
|---|---|---|---|
| Static | `fmt`, `validate`, `tflint` (+ provider ruleset), `-lint=all` (OpenTofu 1.13, experimental warnings) | typos, invalid instance types, unused vars | seconds |
| Unit (plan-only) | `tofu test` with `command = plan` and `mock_provider` / `override_resource` | variable validation, conditional logic, naming, counts | seconds, no cloud |
| Integration | `tofu test` with `command = apply` in a sandbox account | provider-level errors, IAM, real defaults | minutes, costs money, needs cleanup |
| End-to-end | Terratest (Go) or a smoke script against outputs | the thing actually works (HTTP 200, DB reachable) | slowest |

```hcl
# tests/naming.tftest.hcl
mock_provider "aws" {}
variables {
  name = "billing"
  env  = "prod"
}
run "names_follow_convention" {
  command = plan
  assert {
    condition     = aws_s3_bucket.this.bucket == "acme-billing-prod"
    error_message = "bucket name must be acme-<name>-<env>"
  }
}
run "rejects_bad_env" {
  command = plan
  variables { env = "qa1" }
  expect_failures = [var.env]
}
```
Terraform 1.17 adds `mock_provider` support for ephemeral resources; OpenTofu 1.13 supports instance keys and wildcards in resource overrides and requires mock values to match provider schemas (since 1.11).

Integration tests: unique name suffix per run, `prevent_destroy` off in test fixtures, always-run cleanup job (and a nightly sweeper by tag) because failed runs leak resources.

## 3. Policy as code on the plan, not the source
Source scanners (Checkov, Trivy `config`, tflint) see HCL; they miss values computed from variables, modules from registries and defaults. Gate merges on the plan JSON.

```bash
tofu plan -out=tfplan && tofu show -json tfplan > plan.json
conftest test plan.json -p policy/            # Rego
checkov -f plan.json --repo-root-for-plan-enrichment .   # maps findings back to HCL lines
```

Rego v1 (OPA 1.0 made `if`/`contains` mandatory; `opa fmt --rego-v1` migrates old files):
```rego
package main

deny contains msg if {
  rc := input.resource_changes[_]
  rc.type == "aws_s3_bucket_public_access_block"
  some action in rc.change.actions
  action != "delete"
  not rc.change.after.block_public_acls
  msg := sprintf("%s: block_public_acls must be true", [rc.address])
}

deny contains msg if {
  rc := input.resource_changes[_]
  "delete" in rc.change.actions
  startswith(rc.type, "aws_db_")
  msg := sprintf("%s: database delete needs an explicit exception", [rc.address])
}
```
Write policies against `resource_changes[].change.after` (and `actions`), not `planned_values` alone: actions tell you create vs replace vs delete. Unknown values appear in `after_unknown`; treat unknown as "cannot prove compliant" for security-critical fields.

Policy ladder: advisory (comment) for two weeks -> soft-fail with documented exceptions -> hard deny. Every exception has an owner and an expiry date in the policy data, not in a Slack thread.

Engines: Terraform Policy is GA in Terraform 1.17 (`-policies` on `plan`/`apply`/`query`, no experiment flag); Sentinel/OPA run inside HCP Terraform; Pulumi has policy packs (`pulumi policy`, with exceptions applied during preview/up since CLI 3.274.1).

## 4. Plan-review pipeline (any CI)
1. Trigger on PR paths per root (`infra/<root>/**`), one job per changed root.
2. `init` with `-lockfile=readonly`; provider cache keyed on the lock file hash.
3. `plan -out` with a read-only OIDC role; `-lock=false` is acceptable for PR plans only if applies are serialised elsewhere, otherwise keep locks.
4. Render a summary: counts of add/change/replace/destroy, list every replace/destroy address, link the full plan (private artifact, short retention).
5. Policy + misconfiguration gates on `plan.json`.
6. Apply on merge (or on a `/apply` comment with approvals) using the saved plan from the same commit; if the state serial moved, re-plan and require re-approval.
7. Post-apply: run the drift check once to confirm 0 changes.

TACOS and runners: Atlantis/Digger (open source, PR-comment driven, plan/apply locks per directory) vs HCP Terraform/Spacelift/env0/Scalr (hosted runs, policy, drift dashboards). Pick by who must approve and where credentials may live.

## 5. Review heuristics for a plan
- Count first: "+12 ~3 -0" on a tag change means something else moved; find it.
- Any `-/+` on stateful resources = stop and justify.
- IAM: `*` actions, `Principal: "*"`, new trust policies, `iam:PassRole` grants.
- Network: new ingress from `0.0.0.0/0` or `::/0`, new public IPs, route table changes.
- Encryption flags turning false; deletion protection turning off; backup retention dropping.
- `null_resource`/`terraform_data` with `local-exec` added: code running on the CI runner.

## 6. Terragrunt and wrappers
Use Terragrunt (or Terramate) when there are many near-identical roots across accounts/regions and you need DRY backend/provider generation and ordered `run --all`. Cost: another tool between you and the plan; dependency outputs mocked during plan can hide errors. For fewer than ~10 roots, plain directories plus a small Makefile/CI matrix are easier to reason about.
