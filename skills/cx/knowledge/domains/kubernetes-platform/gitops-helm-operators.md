# GitOps, Helm, Kustomize, operators and RBAC

> Read when: writing or upgrading Helm charts (Helm 4), Kustomize bases/overlays, Argo CD Applications/ApplicationSets/sync waves, Flux Kustomizations/HelmReleases, secrets in GitOps, CRDs and operators (controller-runtime, finalizers, status), admission policies (ValidatingAdmissionPolicy, Kyverno), RBAC design. Verified: 2026-12-21 (Helm 4.3.3, Argo CD 3.6.7, Flux 2.10).

## 1. Helm 4 essentials
What changed from Helm 3 (Helm 4.0 shipped 2025-11-12; Helm 3 bug fixes ended 2026-07-08 and security fixes 2026-11-11, so a Helm 3 binary in CI is now unpatched):
| Helm 3 habit | Helm 4 |
|---|---|
| `--atomic` | `--rollback-on-failure` (`--atomic` kept on install as deprecated alias) |
| `--force` | `--force-replace` |
| `--wait` = "pods ready" heuristics | kstatus-based watcher; wait strategy unified (check `helm install --help` for the strategy values) |
| client-side three-way merge | server-side apply supported (HIP-0023) |
| post-renderer = any executable | post-renderers are plugins (HIP-0026); Wasm plugins supported |
| `repo add --no-update` | removed |
| chart API v2 | still the default; v3 charts are experimental behind `HELM_EXPERIMENTAL_CHART_V3` |

Chart design rules:
1. `values.yaml` documents every key with a comment and a safe default; ship `values.schema.json` so bad values fail at `helm install`, not at runtime.
2. Labels: the `app.kubernetes.io/*` set in `_helpers.tpl`; selectors use only `name` + `instance` (never `version` or `chart`, which change every release and are immutable in selectors).
3. No random or time functions in templates (`randAlphaNum`, `now`, `uuidv4`): output changes every render, so GitOps never converges and secrets rotate on upgrade. For generated secrets use `lookup` (note: `lookup` returns empty under `helm template` and in Argo CD rendering) or, better, External Secrets.
4. Checksum annotations (`checksum/config: {{ include (print $.Template.BasePath "/configmap.yaml") . | sha256sum }}`) roll pods when config changes.
5. CRDs in `crds/` are installed once and never upgraded or deleted by Helm; ship CRD upgrades as a separate chart or a pre-install job managed deliberately.
6. Hooks (`pre-upgrade` migrations) run outside the release's rollback: make them idempotent and give them `hook-delete-policy: before-hook-creation,hook-succeeded`. Argo CD maps Helm hooks to its own hooks; Flux 2.9 changed the default post-render strategy to `combined`.
7. Publish charts to an OCI registry (`helm push chart.tgz oci://...`), consume by version and verify signatures/provenance where your registry supports it.
8. Test: `helm lint --strict`, `helm template` + kubeconform, `helm unittest` for template logic, `ct install` (chart-testing) on a kind cluster in CI.

## 2. Kustomize that stays maintainable
- Structure: `base/` (no env specifics) + `overlays/<env>/` (patches, images, replicas, config). Components (`kind: Component`) for optional features shared by several overlays.
- `images:` transformer for tags/digests instead of patches; CI updates it with `kustomize edit set image app=registry/app@sha256:...`.
- `labels:` with `includeSelectors: false` instead of `commonLabels` (which rewrites selectors -> immutable field errors on live Deployments).
- `configMapGenerator`/`secretGenerator` append a content hash to names, so pods roll on change; disable only with a reason.
- Strategic merge patches for simple fields; JSON 6902 patches for list items by index (fragile: prefer SMP with merge keys).
- Avoid deep overlay chains (> 2 levels): every layer is a place for a value to hide.

## 3. Argo CD 3.x patterns
3.0 defaults that change behavior (from the upgrade guide): annotation-based resource tracking, fine-grained RBAC no longer inherits to managed resources (`update/*`, `delete/*` needed), logs RBAC enforced, status fields ignored for all resources in diffs, ignored differences also suppress resource-update reconciles, health no longer persisted in the Application CR, repo config only as Secrets.

- App of apps or `ApplicationSet` (git directory/files generators, cluster generator for fleets, matrix for env x cluster). Use `goTemplate: true` with `missingkey=error`.
- `syncPolicy.automated` with `prune: true` and `selfHeal: true` in non-prod; in prod decide explicitly (many teams keep selfHeal on and prune on with sync windows).
- Ordering: `argocd.argoproj.io/sync-wave` (namespaces, CRDs, operators at negative waves), `PreSync` hooks for migrations, `SkipDryRunOnMissingResource=true` for CRs whose CRD arrives in the same sync.
- Diffs: `ServerSideDiff=true` compare option and `ignoreDifferences` with `jqPathExpressions` / `managedFieldsManagers` for fields owned by controllers (HPA replicas, webhook-injected fields).
- Projects (`AppProject`) restrict source repos, destination namespaces/clusters and cluster-scoped kinds per team: the main multi-tenancy control.
- Rollback: revert the git commit; `argocd app rollback` only while auto-sync is disabled, or it is undone.

## 4. Flux 2.10 patterns
- `GitRepository`/`OCIRepository` -> `Kustomization` (with `dependsOn`, `wait: true`, `healthChecks`, CEL custom health checks since 2.8) -> `HelmRelease` (Helm 4 in helm-controller since 2.8; OCIRepository as chart source).
- Promote by artifact: CI pushes manifests as OCI artifacts (`flux push artifact`), environments follow a tag or semver range.
- Image automation (`ImageRepository`, `ImagePolicy`, `ImageUpdateAutomation`) writes tag bumps back to git: restrict which branches it may push to.
- 2.10 promoted Alert/Event/Provider to `v1`; update manifests that still use beta API versions of those kinds.
- Multi-tenancy: per-tenant service account impersonation on Kustomizations (`serviceAccountName`), `--no-cross-namespace-refs` on controllers.

## 5. Secrets in GitOps
| Option | How | Trade-off |
|---|---|---|
| External Secrets Operator | `ExternalSecret` references a key in AWS/GCP/Azure/Vault; operator writes a Secret | secret store is the source of truth; rotation without git commits |
| SOPS (age/KMS) | encrypted YAML in git; Flux decrypts natively, Argo via plugin | git history holds ciphertext forever; key rotation = re-encrypt |
| Sealed Secrets | encrypt to the cluster's public key | per-cluster; losing the controller key loses all secrets |
Never commit a plain `kind: Secret` with `data`/`stringData`; base64 is encoding, not encryption.

## 6. Operators and CRDs
Build one only when a human runbook for a stateful system is long and repetitive; otherwise Helm + Jobs.
- controller-runtime (Kubebuilder/Operator SDK). Reconcile is level-triggered: compute desired state from spec every time; never rely on event payloads or ordering.
- Idempotent and requeue-friendly: return errors to requeue with backoff; `RequeueAfter` for polling external systems.
- Status: `status.conditions` with `observedGeneration`; update status through the `/status` subresource only.
- Finalizers for external cleanup: add before creating external resources, remove only after cleanup succeeded; a controller that is uninstalled while finalizers remain leaves objects stuck in `Terminating` (patch the finalizer away only after cleaning up by hand).
- Owner references for garbage collection of children (same namespace or cluster-scoped owner only).
- CRD versioning: add `v1beta2` as served, keep one storage version, conversion webhook if schemas differ, migrate stored objects (storage version migration) before removing the old version.
- Validation in the CRD schema (OpenAPI + `x-kubernetes-validations` CEL rules) before writing a validating webhook.

## 7. Admission and policy
- ValidatingAdmissionPolicy (GA, CEL) + binding: in-process, no webhook to keep alive. Example rule: `object.spec.template.spec.containers.all(c, has(c.resources.requests))`.
- MutatingAdmissionPolicy is the in-tree mutation counterpart (check its maturity on your cluster version before relying on it); otherwise Kyverno mutate rules.
- Webhooks: `failurePolicy: Fail` for security controls, `Ignore` for nice-to-haves; exclude `kube-system` and the webhook's own namespace with `namespaceSelector`, or a webhook outage blocks its own recovery.
- Roll out policies in `Audit`/`warn` first, read reports, then `Enforce`.

## 8. RBAC design
- Grant to groups from your IdP, not to individual users; namespace-scoped Roles for teams, a few audited ClusterRoles for platform.
- Aggregate ClusterRoles (`aggregationRule`) to extend `view`/`edit` for CRDs instead of new wide roles.
- Dangerous grants (treat as admin): `*` verbs or resources; `escalate`, `bind`, `impersonate`; `create` on `pods` or workload kinds in a namespace with privileged ServiceAccounts (a pod can mount any SA token there); `get/list/watch secrets`; `nodes/proxy`; `create` on `serviceaccounts/token`; write on `validatingwebhookconfigurations`/`mutatingwebhookconfigurations`.
- `list secrets` returns the secret values, not just names.
- CI/CD and GitOps controllers often hold cluster-admin: scope Argo CD per AppProject and Flux per tenant service account.
