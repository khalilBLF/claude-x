# Infrastructure as code (Terraform, OpenTofu, Pulumi)

> Load when: writing, reviewing, refactoring or debugging Terraform/OpenTofu or Pulumi: `*.tf`, `*.tfvars`, `*.tofu`, `.terraform.lock.hcl`, `Pulumi.yaml`, `Pulumi.<stack>.yaml`, backends and state, locking, modules, `moved`/`import`/`removed` blocks, drift, plan review in CI, policy as code (OPA/Conftest, Checkov, Trivy, Terraform Policy, Sentinel, Pulumi policies), secrets out of state, Terragrunt, Atlantis. Skip when: only picking a hosting platform or writing a Dockerfile (domain `devops-cloud`), Kubernetes manifests (domain `kubernetes-platform`), CI pipeline design (domain `ci-cd-release`). Pairs with: `devops-cloud`, `security`, `ci-cd-release`. Verified: 2026-12-21.

## Inspect first
1. Engine and versions: `tofu version` / `terraform version`, `required_version`, the `terraform {}`/`language {}` block, `.terraform.lock.hcl` (which platforms have hashes). Never mix engines on one state.
2. Backend: where state lives, locking (`use_lockfile`, DynamoDB, GCS/azurerm native, HCP/TACOS), encryption (OpenTofu `encryption {}` block, KMS), who can read the bucket. State is a secret store whether you like it or not.
3. State layout: one state per environment and per blast radius? `terraform_remote_state` webs? `tofu state list | wc -l` above ~500 resources means slow plans and wide blast radius.
4. Module sources and pins: registry `version`, git `?ref=` (tag or SHA), local paths; provider constraints in `required_providers`.
5. How changes reach prod: who runs `apply`, from where (laptop, CI, Atlantis, Spacelift, HCP), with which identity (OIDC role vs static keys), and whether the applied plan is the reviewed plan.
6. Existing guardrails: `checkov`, `trivy config`, `tflint`, `conftest`, Terraform Policy / Sentinel / Pulumi policy packs, `prevent_destroy`.
7. Pulumi: backend, secrets provider, `Pulumi.<stack>.yaml` (no plain secrets), ESC.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Engine | OpenTofu 1.13 (1.13.12 and 1.12.14 both 2026-12-17; only 1.12/1.13 supported) for new code | Terraform 1.17 (1.17.3, 2026-12-02, BUSL) when HCP Terraform, Stacks or Terraform Policy are in use |
| AWS state | S3 + `use_lockfile = true` (lock object next to state) + SSE-KMS + versioning | keep `dynamodb_table` only during migration: deprecated, to be removed |
| State encryption | OpenTofu `encryption {}` with KMS/OpenBao key provider, state and plan | Terraform: bucket SSE-KMS plus tight IAM is all you get |
| State split | per environment x per layer (network, data, compute, edge); < ~300 resources each | one state for tiny projects |
| Environments | separate root modules or directories per env, shared modules | workspaces only for short-lived, identical copies (previews) |
| Module pins | registry `~> X.Y` in apps, exact in shared platform; git `?ref=<sha or tag>` | local `./modules` inside one repo |
| Provider pins | `~> major.minor` + committed lock file with all CI/dev platforms (`providers lock -platform=...`) | exact pins for providers with risky minors |
| CI flow | PR: `fmt -check`, `validate`, lint, `plan -out`, policy on plan JSON, plan comment; merge: apply that saved plan | Atlantis/Digger when many roots and reviewers |
| Secrets | generate in the provider (`manage_master_user_password`), ephemeral resources + write-only args, or secret manager references | `random_password` only if state is encrypted and access-tight |
| Policy | Checkov or Trivy on HCL + OPA/Conftest (Rego v1) on plan JSON; Terraform Policy (GA in 1.17, `-policies`) on HCP | Pulumi CrossGuard policy packs for Pulumi |
| Pulumi | TS/Python/Go program, Pulumi Cloud or S3 backend with KMS secrets provider, ESC for config | YAML for very small stacks |

## Rules
1. `apply` only the saved plan that was reviewed (`plan -out=tfplan` -> review -> `apply tfplan`); `apply -auto-approve` without a plan file re-plans and applies something nobody read.
2. Claude never runs `apply`, `destroy`, `state rm/mv`, `import` against real infra, or `force-unlock` without the owner's explicit yes; `plan` is free.
3. Every root has remote state with locking and encryption; local state is for throwaway labs only.
4. Pin everything that resolves at init: `required_version`, providers in `required_providers`, modules (`version` or `?ref=`), and commit `.terraform.lock.hcl`.
5. Refactor with `moved`, adopt with `import` blocks, drop with `removed { lifecycle { destroy = false } }`: code-reviewed and planned, never CLI state surgery as a first resort.
6. Read every plan for `-/+` (replace), `must be replaced`, `forces replacement`, deletes and IAM/network changes; a rename that shows destroy+create needs a `moved` block, not courage.
7. Stateful resources (databases, buckets, KMS keys, DNS zones) get `prevent_destroy` (or deletion protection on the provider side) and live in their own state.
8. Use `for_each` with stable keys for collections; `count` only for 0/1 (OpenTofu: `lifecycle { enabled = ... }`). Removing item 0 from a `count` list shifts and recreates every later item.
9. No secret literal in `.tf`, `.tfvars` or `Pulumi.<stack>.yaml`; outputs that carry secrets are `sensitive = true` (Pulumi: `pulumi.secret`, `config.requireSecret`).
10. Provider credentials in CI come from OIDC roles scoped per environment; plan roles are read-only, apply roles exist only in the protected apply job.
11. Drift is a signal, not a chore: scheduled `plan -detailed-exitcode` (exit 2 = drift), alert, then decide: codify (update code) or revert (apply); never `ignore_changes = all` to silence it.
12. Modules expose intent, not every provider argument; validate inputs (`validation` blocks, types with `optional()` defaults) and pin providers' minimum versions inside modules, never maximum-exact.

**Expert moves.**
- Size states by blast radius and plan time: > 3-4 min plans or > ~300 resources = split along lifecycle lines (network rarely changes, apps change daily).
- `-refresh=false` is a PR-plan speed trick for giant states only; the apply path always refreshes. Terraform 1.17 `-minimal-refresh` refreshes only resources with proposed changes.
- Treat `-target` as an incident tool: every targeted apply leaves the rest of the config unproven; follow with a full plan the same day.
- Promote the same module version through environments (dev -> staging -> prod pins), the way you promote an image digest.
- When a plan shows thousands of updates after a provider upgrade, stop: read the provider's upgrade guide, upgrade one minor at a time, and diff plans before and after.
- OpenTofu 1.13 `-lint=all` on `validate`/`plan`/`apply` (experimental, warnings only) flags unused variables (`core:unused-variable`) and `count` used where `enabled` fits (`core:count-instead-enabled`).
- Plan JSON, not HCL, is what policy must judge: module defaults, variable values and registry modules only exist there; treat `after_unknown` security fields as non-compliant.
- Discovery before import: Terraform 1.14+ `terraform query` with `list` blocks in a `*.tfquery.hcl` file finds unmanaged objects and generates `resource` + `import` blocks (provider coverage still partial); OpenTofu: `import` blocks + `-generate-config-out`.

## Patterns
**Backend (S3, native locking).**
```hcl
terraform {
  required_version = ">= 1.12.0"
  backend "s3" {
    bucket       = "acme-tfstate-prod"
    key          = "network/terraform.tfstate"
    region       = "eu-west-3"
    use_lockfile = true   # needs s3:GetObject/PutObject/DeleteObject on the .tflock object
    encrypt      = true
    kms_key_id   = "arn:aws:kms:eu-west-3:111122223333:key/<id>"
  }
}
```
Bucket: versioning on, public access blocked, access limited to plan/apply roles; state history is your undo button.

**Refactor without destroy.**
```hcl
moved {
  from = aws_instance.web
  to   = module.web.aws_instance.this
}
import {
  to = aws_s3_bucket.logs
  id = "acme-logs-prod"
}
removed {
  from = aws_iam_user.legacy
  lifecycle {
    destroy = false
  }
}
```
Plan must show `has moved to`, `will be imported`, `will be removed from state`: zero creates/destroys.

**for_each instead of count.**
```hcl
resource "aws_iam_user" "dev" {
  for_each = toset(var.developers)     # keys = names: removing one touches only that one
  name     = each.key
}
```

**Plan-review CI (provider-neutral).** `tofu init -lockfile=readonly` -> `tofu fmt -check -recursive` -> `tofu validate` -> `tflint` -> `tofu plan -out=tfplan -lock-timeout=5m` -> `tofu show -json tfplan > plan.json` -> `conftest test plan.json` + `checkov -f plan.json` -> post summary -> on merge, apply the stored `tfplan` with the same lock file and provider cache.

**Secret without state exposure (Terraform/OpenTofu 1.11+).** Ephemeral resource or variable (`ephemeral = true`) feeding a write-only argument; the value never lands in state or plan, so the plan cannot diff it: rotate by bumping the version argument.
```hcl
ephemeral "random_password" "db" { length = 32 }
resource "aws_secretsmanager_secret_version" "db" {
  secret_id                = aws_secretsmanager_secret.db.id
  secret_string_wo         = ephemeral.random_password.db.result
  secret_string_wo_version = 1   # bump to rotate
}
resource "aws_db_instance" "main" {
  # ...
  password_wo         = ephemeral.random_password.db.result
  password_wo_version = 1
}
```
Simplest on RDS: `manage_master_user_password = true` (AWS owns rotation in Secrets Manager).

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| `Error acquiring the state lock` forever | crashed run left a lock | confirm no run is alive, then `force-unlock <id>` with the owner |
| Plan replaces a resource after renaming it | address changed with no `moved` | add `moved {}`; plan again until 0 destroy |
| Deleting one list item recreates many | `count` with index addressing | migrate to `for_each` with `moved` per index |
| Thousands of diffs after `init -upgrade` | provider major/minor jumped | pin, read upgrade guide, upgrade stepwise |
| `inconsistent dependency lock file` / checksum mismatch in CI | lock file missing CI platform hashes | `providers lock -platform=linux_amd64 -platform=darwin_arm64 ...` |
| Applied change differs from reviewed one | apply re-planned | apply the saved plan file; fail if stale |
| `Saved plan is stale` | state changed since plan | re-plan and re-review; serialise applies per state |
| Perpetual diff on tags/ordering | provider normalisation or another system writing | fix the argument form; `ignore_changes` on that one attribute with a comment |
| `Provider configuration not present` on destroy | provider block removed with resources still in state | restore provider, `removed` or destroy first |
| Value "known after apply" breaks `for_each` | keys derive from computed attributes | key on input values; OpenTofu 1.13 `convert`/`assume*` hints, or split applies |
| Secret visible in plan output or state | literal or non-sensitive output | `sensitive`, ephemeral + write-only, secret manager; rotate the leaked value |
| Updates/replaces on `base64gzip` users after moving to OpenTofu 1.13 | output equivalent but not byte-identical | accept once after review; 1.13 also removed WinRM provisioners and is the last 32-bit build |
| Pulumi `pending operations` blocks `up` | interrupted update | `pulumi refresh`, then `pulumi cancel`/`stack export`-edit-import with the owner |

## Security
- State and plan files hold every attribute in clear text (passwords, private keys, connection strings): encrypt, restrict read to plan/apply roles, never upload plans as public CI artifacts, set artifact retention short.
- CI: OIDC with `sub` pinned to repo + environment; separate read-only plan role from apply role; fork PRs never run `plan` with cloud credentials (`plan` executes providers and external data sources).
- `external` data sources, `local-exec`, and malicious modules run code during plan: review new module sources like dependencies; pin by SHA for third parties.
- Policy floor (enforced on plan JSON): no public buckets, no `0.0.0.0/0` on admin ports (probe `tf-admin-port-open-to-world` in `devops-cloud`), encryption on, deletion protection on data stores, IAM without `*:*`.
- Provider mirror (`provider_installation` / OCI mirror) for air-gapped or supply-chain controlled builds; verify hashes.

## Performance
- Plan time tracks resource count and refresh calls: split states, raise `-parallelism` within API rate limits, cache `TF_PLUGIN_CACHE_DIR` in CI.
- Avoid `terraform_remote_state` chains; publish outputs to SSM/Consul or use data sources by tag/name.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Format | `tofu fmt -check -recursive` | FAIL on diff |
| Static | `tofu validate` (`-lint=all` on 1.13, experimental), `tflint --recursive` | FAIL on errors |
| Misconfig | `checkov -d .` or `trivy config .` | FAIL on high |
| Plan | `tofu plan -out=tfplan -detailed-exitcode` | 0 none, 2 changes: read every replace/delete |
| Policy on plan | `tofu show -json tfplan > plan.json && conftest test plan.json` | FAIL on deny |
| Module tests | `tofu test` / `terraform test` with `mock_provider` | PASS/FAIL |
| Drift | scheduled `plan -refresh-only -detailed-exitcode` | 2 = drift, open an issue |
| Pulumi | `pulumi preview --diff`, `pulumi policy` packs | review replaces |
No credentials or backend in the sandbox: `init -backend=false` + `validate` + tests with mocks; report plan as NOT_RUN(unavailable).

## Review checklist
- [ ] Remote backend with locking and encryption; one state per env/layer.
- [ ] Versions pinned: engine, providers, modules; lock file committed with CI platforms.
- [ ] Plan attached; no unexplained replace/delete; renames use `moved`.
- [ ] `for_each` with stable keys; `count` only for 0/1.
- [ ] Data stores protected (`prevent_destroy`, deletion protection, own state).
- [ ] No secret literals; secret outputs sensitive; ephemeral/write-only where supported.
- [ ] OIDC roles, read-only plan role, apply only from the protected path.
- [ ] Policy and misconfiguration scans run on the plan, not only on HCL.
- [ ] Drift detection scheduled with an owner.

## Go deeper
- `state-and-refactoring.md`: open for state backends and migration, locking incidents, `moved`/`import`/`removed`, splitting or merging states, Terraform -> OpenTofu switch, drift handling, state encryption setup.
- `modules-testing-policy.md`: open for module design and versioning, `tofu test`/`terraform test` with mocks, policy as code on plan JSON (Rego v1, Checkov, Terraform Policy), plan-review CI and TACOS.
- `pulumi.md`: open for Pulumi programs: stacks, config and secrets, ESC, component resources, aliases (refactor), import, Automation API, policy packs, state surgery.

## Sources
- OpenTofu release lines, https://endoflife.date/opentofu ; Terraform release lines, https://endoflife.date/terraform
- OpenTofu 1.13 changelog, https://raw.githubusercontent.com/opentofu/opentofu/v1.13/CHANGELOG.md ; 1.12 changelog, https://raw.githubusercontent.com/opentofu/opentofu/v1.12/CHANGELOG.md ; What's new in 1.11, https://opentofu.org/docs/intro/whats-new/
- InfoQ, OpenTofu 1.13 linting, https://www.infoq.com/news/2026/10/opentofu-1-13-unknown-values/
- Terraform v1.17.0 release notes, https://newreleases.io/project/github/hashicorp/terraform/release/v1.17.0
- Terraform S3 backend (use_lockfile, DynamoDB deprecation), https://developer.hashicorp.com/terraform/language/backend/s3
- OPA 1.0 Rego changes, https://openpolicyagent.org/docs/edge/opa-1 ; write-only arguments, https://developer.hashicorp.com/terraform/language/manage-sensitive-data/write-only ; OpenTofu state encryption, https://opentofu.org/docs/language/state/encryption/
- Terraform search (1.14), https://www.hashicorp.com/blog/terraform-search-and-import-find-resources-and-bring-them-into-terraform
- Pulumi CLI November 2026 releases, https://www.pulumi.com/releases/changelog/2026-12-02-cli-and-sdk-november-releases.md
