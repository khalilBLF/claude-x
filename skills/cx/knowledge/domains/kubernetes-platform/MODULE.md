# Kubernetes platform engineering

> Load when: running or designing a Kubernetes platform, not just one manifest: QoS and resource math, scheduling, autoscaling (HPA, KEDA, VPA, in-place resize, Karpenter), Gateway API, ingress-nginx migration, NetworkPolicy, kube-proxy modes, DNS, storage, RBAC, admission, CRDs/operators, Helm 4, Kustomize, Argo CD/Flux, cluster upgrades; files `Chart.yaml`, `values*.yaml`, `templates/*.yaml`, `kustomization.yaml`, Argo `Application`/`ApplicationSet`, Flux `Kustomization`/`HelmRelease`. Skip when: one app's Deployment fields, probes and shutdown (`devops-cloud` -> `kubernetes-production.md`), whether to use Kubernetes at all (`devops-cloud`), cloud resources via Terraform (`infrastructure-as-code`). Pairs with: `devops-cloud`, `observability-sre`, `security`, `ci-cd-release`. Verified: 2026-12-21.

## Inspect first
1. Versions and skew: `kubectl version` (server vs client within one minor), managed offering's supported minors, node kubelet versions (`kubectl get nodes -o wide`). Kubernetes 1.38 is current upstream (2026-12-16); managed clouds lag.
2. Deprecated APIs in use before any upgrade: `kubectl get --raw /metrics | grep apiserver_requested_deprecated_apis`, `pluto detect-files -d .`, `kubent`.
3. What owns each object: Helm release (`meta.helm.sh/release-name`), Argo CD tracking annotation (`argocd.argoproj.io/tracking-id`, the default since 3.0), Flux labels, an operator's ownerReferences. Editing an owned object by hand is reverted or causes drift fights.
4. Capacity truth: `kubectl describe node` allocatable vs requests, `kubectl top`, Pending pods and their events, PDBs (`kubectl get pdb -A`), priority classes.
5. Networking stack: CNI (Cilium, Calico, cloud VPC CNI) and whether it enforces NetworkPolicy; ingress or Gateway controller and its version; whether ingress-nginx (retired March 2026, no more security fixes) is still serving traffic.
6. GitOps layout: repo per env or path per env, app-of-apps/ApplicationSets, sync policies (prune, selfHeal), sync waves, secret strategy (External Secrets, SOPS, Sealed Secrets).
7. RBAC exposure: `kubectl auth can-i --list --as=system:serviceaccount:<ns>:<sa>`, ClusterRoleBindings to `cluster-admin`, wildcard Roles.

## Defaults
| Choice | Default (verified 2026-12) | When to deviate |
|---|---|---|
| North-south traffic | Gateway API (`Gateway`, `HTTPRoute`, `GRPCRoute`; ListenerSet, TLSRoute, CORS filter and ReferenceGrant standard since v1.5; TCPRoute/UDPRoute `v1` since v1.6, `v1alpha2` deprecated; new experimental kinds live in `gateway.networking.x-k8s.io` with an `X` prefix) with a conformant controller (Envoy Gateway, Cilium, Istio, NGINX Gateway Fabric, cloud LB) | keep Ingress on a maintained controller only when tooling forces it |
| ingress-nginx | migrate off (retired March 2026: no releases, no CVE fixes) | none for internet-facing traffic |
| Packaging | Helm 4 (4.3.x): `--rollback-on-failure` (was `--atomic`), `--force-replace` (was `--force`), kstatus-based waits, SSA support, post-renderers as plugins | Kustomize for in-house apps with few knobs; both via `helmCharts` in Kustomize or Flux post-renderers |
| GitOps | Argo CD 3.6 (3.6.7; supported 3.4-3.6, 3.3 ended 2026-11-03) or Flux 2.10 (Helm 4 in helm-controller since 2.8) | push-based `kubectl apply` from CI only for tiny clusters |
| Autoscaling pods | HPA `autoscaling/v2` on CPU or a leading signal; scale to zero in core HPA (beta, on by default since 1.37: `minReplicas: 0` + an object/external metric); KEDA 2.21 for event sources HPA cannot read (tested on Kubernetes 1.34-1.36: check its matrix on 1.37+) | VPA in recommend mode for sizing; in-place resize (container level GA 1.35, pod-level resources + pod-level resize GA 1.38, needs containerd/CRI-O support) |
| Service proxy | kube-proxy `nftables` mode (GA 1.33, kernel 5.13+) or the CNI's eBPF replacement | `iptables` while kernels are older; never new `ipvs` (deprecated 1.35, removal planned for 1.40) |
| Autoscaling nodes | Karpenter (AWS, Azure) or Cluster Autoscaler | fixed node pools for steady, licensed or GPU workloads |
| Policy/admission | ValidatingAdmissionPolicy (CEL, in-tree) for simple rules; Kyverno or Gatekeeper for mutation, generation, reports | webhooks only when CEL cannot express it |
| Secrets | External Secrets Operator from a cloud secret store; SOPS (age) for GitOps-encrypted files | Sealed Secrets in small single-cluster setups |
| Storage | CSI driver with `WaitForFirstConsumer`, `allowVolumeExpansion: true`, `reclaimPolicy: Retain` for data | managed DBs instead of StatefulSets for primary data |

## Rules
1. Every container sets CPU and memory requests; memory limit = request for critical workloads (Guaranteed or near), no CPU limit on latency-sensitive services unless the platform mandates it.
2. Replicas of anything user-facing spread across zones (`topologySpreadConstraints`, `maxSkew: 1`, `whenUnsatisfiable: ScheduleAnyway` unless strict HA is required) and are covered by a PDB that still allows one disruption.
3. Never let GitOps and an autoscaler fight: omit `replicas` from Deployments managed by an HPA/KEDA (or ignore it in Argo `ignoreDifferences`).
4. Every namespace gets: Pod Security Admission label, default-deny ingress NetworkPolicy plus DNS egress, ResourceQuota and LimitRange (defaults so request-less pods still schedule sanely).
5. RBAC: no wildcards in verbs/resources outside break-glass; `escalate`, `bind`, `impersonate`, `create pods`, `get secrets`, and `nodes/proxy` are privilege-escalation grants and need review like `cluster-admin`.
6. Secrets never land in git in plain `data`/`stringData`; Helm charts never generate secrets with `randAlphaNum` on every render (rotates on each upgrade); use `lookup` or an external secret.
7. CRDs are installed and upgraded deliberately (Helm does not upgrade `crds/`), before the controllers that need them; deleting a CRD deletes every custom resource of that kind.
8. Upgrades go one minor at a time: control plane, then add-ons (CNI, CSI, ingress/gateway, cert-manager, metrics), then nodes by surge or blue/green pools; deprecated APIs removed first.
9. Kustomize uses `labels:` (with `includeSelectors: false` for added labels) instead of `commonLabels`, because selector changes are immutable on Deployments and break `apply`.
10. Prefer server-side apply (`kubectl apply --server-side --field-manager=<tool>`) for controllers and GitOps; never mix client-side and server-side apply on the same object without migrating managedFields.

**Expert moves.**
- Size requests from p95 usage over 7 days plus 15-30 % headroom; the scheduler bin-packs on requests, so inflated requests cost money and starved requests cost incidents.
- HPA target 60-75 % CPU for web services; below 50 % wastes nodes, above 80 % leaves no room for the 15 s metrics lag plus pod start time.
- Set `behavior.scaleUp` with a policy allowing +100 % per 15-30 s and keep scale-down stabilization at 300 s (the default) or longer for spiky traffic.
- Leave 1 pod of headroom per zone with a low-priority placeholder Deployment (pause pods + negative PriorityClass) when scale-up latency matters more than cost.
- Namespaces are a soft tenant boundary; hard tenants get separate clusters or tainted node pools plus policy.

## Patterns
**HPA v2 with sane behavior.**
```yaml
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata: { name: api }
spec:
  scaleTargetRef: { apiVersion: apps/v1, kind: Deployment, name: api }
  minReplicas: 3
  maxReplicas: 30
  metrics:
    - type: Resource
      resource: { name: cpu, target: { type: Utilization, averageUtilization: 70 } }
  behavior:
    scaleUp:   { policies: [{ type: Percent, value: 100, periodSeconds: 30 }] }
    scaleDown: { stabilizationWindowSeconds: 300, policies: [{ type: Percent, value: 20, periodSeconds: 60 }] }
```

**Gateway API route (replaces an Ingress).**
```yaml
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata: { name: shop, namespace: shop }
spec:
  parentRefs: [{ name: public, namespace: gateway-system, sectionName: https }]
  hostnames: ["shop.example.com"]
  rules:
    - matches: [{ path: { type: PathPrefix, value: /api } }]
      backendRefs: [{ name: shop-api, port: 8080, weight: 90 }, { name: shop-api-canary, port: 8080, weight: 10 }]
```
Gateway owned by the platform team, routes by app teams: the role split is the point.

**Namespace baseline (default deny + DNS).**
```yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: { name: default-deny, namespace: shop }
spec: { podSelector: {}, policyTypes: [Ingress, Egress],
  egress: [{ to: [{ namespaceSelector: {}, podSelector: { matchLabels: { k8s-app: kube-dns } } }],
             ports: [{ protocol: UDP, port: 53 }, { protocol: TCP, port: 53 }] }] }
```

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Pods Pending, nodes look half empty | requests too high, or spread/anti-affinity unsatisfiable | right-size requests; `ScheduleAnyway`; check taints and PVC zones |
| Evictions under memory pressure hit the wrong pods | BestEffort/Burstable QoS | requests on everything; Guaranteed for critical pods |
| HPA and Argo CD flap replicas | `replicas` in git while HPA scales | drop `replicas` or `ignoreDifferences` on `/spec/replicas` |
| `field is immutable` on Deployment selector | label change through `commonLabels` or chart rename | new Deployment name or delete/recreate with `--cascade=orphan` planned |
| Upgrade blocked: `no matches for kind ... in version` | removed API (`policy/v1beta1`, `autoscaling/v2beta2`, `batch/v1beta1`) | migrate manifests with `kubectl convert` plugin or by hand, then upgrade |
| Node drain hangs | PDB `maxUnavailable: 0` / `minAvailable: 100%`, single replica | allow 1 disruption; scale to 2 before drain |
| Secret changes every `helm upgrade` | `randAlphaNum` in template | `lookup` existing secret or External Secrets |
| Gateway route not attached | `allowedRoutes` namespace rule, missing ReferenceGrant for cross-namespace backend | check `status.parents[].conditions` on the route |
| DNS latency, 5x lookups per request | `ndots:5` with external names | FQDN with trailing dot, `dnsConfig.options ndots: 2`, NodeLocal DNSCache |
| Argo CD shows OutOfSync forever | defaulted fields, CRD status, mutating webhook | `ignoreDifferences` with jqPathExpressions, SSA diff (`ServerSideDiff=true`) |
| KEDA and an HPA both target a Deployment | user-created HPA next to ScaledObject | delete the HPA: KEDA creates and owns its own |
| kubelet will not start after a node upgrade | cgroup v1 host (`failCgroupV1` defaults to true since 1.35) or a removed feature gate still set (1.38 removed a batch of long-GA gates) | move nodes to cgroup v2; delete stale `--feature-gates` entries first |
| Routes behave differently after leaving ingress-nginx | its quirks: case-insensitive prefix regex, `use-regex` applying to every path of the host, `rewrite-target` implying regex, trailing-slash redirects, URL normalization | `ingress2gateway` 1.0 (30+ annotations) as a draft, then diff real responses |

## Security
- Admission: Pod Security `restricted` per namespace (fields in `kubernetes-production.md`); block `latest` tags, hostPath, privileged and missing requests with ValidatingAdmissionPolicy or Kyverno.
- RBAC review: `kubectl auth can-i --list`, `rbac-tool`/`kubectl-who-can` for `secrets`, `pods/exec`, `create pods` (= any mounted secret), `escalate`/`bind`/`impersonate`.
- Workload identity (IRSA/EKS Pod Identity, GKE/Azure Workload Identity) instead of cloud keys in Secrets; one ServiceAccount per app; `automountServiceAccountToken: false` by default.
- ingress-nginx annotations like `configuration-snippet` allowed arbitrary NGINX config (the 2025 IngressNightmare class of bugs); moving to Gateway API removes that surface.
- Supply chain: admit only signed images from your registries (Kyverno `verifyImages`, Sigstore policy-controller); pin Helm charts by version and digest for OCI charts.

## Performance
- Bin-packing: requested vs used per namespace (OpenCost, `kubectl top`); target request utilisation 60-75 %.
- Control plane: watch `apiserver_request_duration_seconds` and webhook latency; slow admission webhooks (`timeoutSeconds` default 10) stall every deploy; set `failurePolicy` deliberately.
- etcd object count: Events, ReplicaSet history (`revisionHistoryLimit: 3-5`), finished Jobs (`ttlSecondsAfterFinished`).

## Verify
| Check | Command | Verdict |
|---|---|---|
| Render | `helm template . -f values-prod.yaml` / `kustomize build overlays/prod` | renders without error |
| Schema | `kubeconform -strict -summary -kubernetes-version <cluster version>` on rendered output (CRD schemas via `-schema-location`) | FAIL on invalid |
| Lint | `helm lint --strict`, `kube-linter lint`, `trivy config` | FAIL on high |
| Policy | `kyverno apply policies/ --resource rendered.yaml` or `gator test` | FAIL on deny |
| Deprecated APIs | `pluto detect-files -d rendered/ --target-versions k8s=<next version>` | FAIL on removed |
| Server dry run | `kubectl apply --server-side --dry-run=server -f rendered.yaml` | needs cluster, else NOT_RUN(unavailable) |
| GitOps diff | `argocd app diff <app> --local <path>` / `flux diff kustomization` | review before merge |
| RBAC | `kubectl auth can-i --list --as=system:serviceaccount:<ns>:<sa>` | no wildcard, no secrets read unless needed |

## Review checklist
- [ ] Requests on every container; QoS intentional; no CPU limit on latency paths without reason.
- [ ] Spread across zones; PDB permits one disruption; HPA/KEDA owns replicas.
- [ ] Namespace baseline: PSA label, default-deny NetworkPolicy, quota, LimitRange.
- [ ] No removed API versions; upgrade path one minor at a time.
- [ ] RBAC without wildcards or escalation verbs; workload identity instead of keys.
- [ ] No plain secrets in git; no per-render random secrets in charts.
- [ ] Gateway API (or a maintained Ingress controller); no ingress-nginx in production.
- [ ] GitOps sync policy explicit (prune, selfHeal, waves); diffs clean.

## Go deeper
- `scheduling-autoscaling.md`: open for QoS math, requests/limits sizing, priority and preemption, spread/affinity, HPA/KEDA/VPA/in-place resize, Karpenter and Cluster Autoscaler tuning, GPU and batch.
- `networking-storage.md`: open for Services and EndpointSlices, Gateway API design and ingress-nginx migration, NetworkPolicy recipes, DNS, service mesh choice, CSI, StatefulSets, snapshots and volume expansion.
- `gitops-helm-operators.md`: open for Helm 4 chart design and migration, Kustomize overlays, Argo CD 3.x and Flux 2.10 patterns, secrets in GitOps, CRDs, operators and admission policies, RBAC design.
- `cluster-upgrades.md`: open for version skew, upgrade runbook, removed APIs, node pool rotation, add-on compatibility, rollback limits, day-2 checks.
- `../devops-cloud/kubernetes-production.md`: per-Deployment basics (probes, graceful shutdown, security context, symptom table).

## Sources
- Kubernetes v1.38 release, https://kubernetes.io/blog/2026/12/16/kubernetes-v1-38-release/
- Gateway API v1.5, https://kubernetes.io/blog/2026/04/21/gateway-api-v1-5/
- Ingress NGINX retirement, https://www.kubernetes.io/blog/2025/11/11/ingress-nginx-retirement/
- Helm 4 released, https://helm.sh/blog/helm-4-released ; Helm 4 changelog, https://helm.sh/docs/changelog
- Argo CD release lines, https://endoflife.date/argo-cd ; Argo CD 2.14 -> 3.0 upgrade notes, https://argo-cd.readthedocs.io/en/stable/operator-manual/upgrading/2.14-3.0/
- Flux roadmap and releases, https://fluxcd.io/roadmap
- KEDA release lines and tested Kubernetes ranges, https://www.endoflife.date/keda
- Kubernetes blog: HPA scale to zero beta (1.37), https://kubernetes.io/blog/2026/09/02/kubernetes-v1-37-hpa-scale-to-zero-beta/ ; IPVS removal plan, https://kubernetes.io/blog/2026/11/16/ipvs-removal/ ; cgroup v2 shift, https://kubernetes.io/blog/2026/10/06/kubernetes-cgroups-v2-shift/
