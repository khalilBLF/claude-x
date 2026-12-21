# Cluster upgrades and day-2 operations

> Read when: planning or running a Kubernetes minor upgrade (managed EKS/GKE/AKS or self-managed), removed or deprecated APIs, node pool rotation, add-on compatibility, an upgrade went wrong, or setting a recurring upgrade cadence. Verified: 2026-12-21 (upstream 1.38 released 2026-12-16; release post, IPVS, cgroup v2 and HPA scale-to-zero posts read).

Upstream ships three minors a year and supports each for about 14 months; managed providers add their own support windows and extended-support fees. Falling two minors behind turns a routine upgrade into a migration project. Budget one upgrade per quarter.

## 1. Version skew you must respect
| Component | Allowed skew (upstream policy) |
|---|---|
| kube-apiserver instances in HA | within one minor of each other (during the upgrade) |
| kubelet | up to three minors older than the apiserver, never newer |
| kube-controller-manager, scheduler | not newer than the apiserver, up to one minor older |
| kubectl | one minor older or newer than the apiserver |
Consequence: control plane first, nodes after; you cannot skip control-plane minors (1.36 -> 1.38 is two upgrades), but old node pools can wait while the control plane moves, within the kubelet window.

## 2. Pre-flight (a week before)
1. Read the release notes' "Urgent upgrade notes" and deprecation sections for every minor you cross, and your provider's upgrade notes (default changes, retired AMIs/OS images).
2. Removed APIs: `pluto detect-files -d <rendered manifests>`, `pluto detect-helm -A`, `kubent`, and the apiserver metric `apiserver_requested_deprecated_apis` (shows live clients, including controllers and CI scripts). Fix sources in git, not just live objects.
3. Helm releases with removed APIs in their stored manifests cannot upgrade or roll back: rewrite the release secret with the `helm-mapkubeapis` plugin before the cluster upgrade.
4. Add-on matrix: CNI, CSI drivers, CoreDNS, kube-proxy, metrics-server, ingress/gateway controller, cert-manager, service mesh, Argo CD/Flux, KEDA, Karpenter/Cluster Autoscaler, policy engines, monitoring agents. Each has a supported Kubernetes range: upgrade add-ons that do not support the target first.
5. Capacity: surge nodes available (quota), PDBs allow at least one disruption per workload, single-replica workloads known and accepted.
6. Backups: etcd snapshot (self-managed) or cluster config export; Velero backup of critical namespaces; a tested restore path.
7. Run the upgrade on a staging cluster built from the same manifests with production-like add-ons; keep it one minor ahead of prod as the canary.

## 3. Runbook
1. Freeze deploys to the cluster (GitOps: pause auto-sync for risky apps or use sync windows).
2. Upgrade the control plane (managed: one API call; self-managed: kubeadm `upgrade plan`/`upgrade apply` on the first control-plane node, then the others).
3. Upgrade cluster add-ons that ship with the control plane (managed add-on versions) and the ones you run.
4. Nodes, choose one:
   - Surge in place: `maxSurge` new nodes, cordon + drain old (`kubectl drain --ignore-daemonsets --delete-emptydir-data --timeout=10m`), respecting PDBs.
   - Blue/green node pools: create a new pool at the target version, taint the old pool `NoSchedule`, drain old nodes gradually, delete the pool. Safest rollback: untaint the old pool.
   - Karpenter: bump the AMI/image selector or rely on drift detection; control churn with disruption budgets.
5. Watch: `kubectl get nodes`, Pending pods, `kubectl get events -A --sort-by=.lastTimestamp`, error rates and latency SLOs; pause between batches.
6. Unfreeze; record versions; schedule the next one.

## 4. Rollback reality
- Control-plane minor upgrades are effectively one-way: managed providers do not downgrade the apiserver, and etcd data may be migrated to new storage versions. Rollback = restore into a new cluster from backups and redeploy from git.
- Node pools roll back easily (old pool kept), which is why blue/green pools are the default for production.
- GitOps makes "new cluster, same git" the real disaster-recovery plan: test it twice a year.

## 5. Things that broke real upgrades
| Symptom after upgrade | Cause | Prevention |
|---|---|---|
| Deploys fail with `no matches for kind` | manifests or charts still on removed API versions | pluto in CI on rendered manifests |
| Helm `upgrade` fails on old release | removed API in stored release manifest | `helm mapkubeapis` before upgrading |
| Drains never finish | PDB `maxUnavailable: 0`, single replica with `minAvailable: 1` | PDB lint; 2+ replicas |
| Pods cannot pull images on new nodes | new node OS lacks registry credentials helper or IAM role | include node IAM/credential provider in the node template |
| Networking breaks on some nodes | CNI version unsupported on the new minor | upgrade CNI first |
| Webhook timeouts block all writes | webhook pod evicted while `failurePolicy: Fail` | webhook HA (2+ replicas, PDB), namespace exclusions |
| Swap-enabled nodes behave differently | 1.38 on cgroup v2 + `LimitedSwap`: swap for pods with pod-level resources follows pod-level memory, so pod-level request = limit means no swap for any container | check pods that rely on swap before upgrading |
| Logs/metrics agents crash | agent pinned to an API or cgroup version | upgrade agents in staging first |

## 6. Version-specific traps, 1.35 -> 1.40 (verified on the Kubernetes blog 2026-12)
| Crossing | What breaks | Do before |
|---|---|---|
| to 1.35+ | kubelet refuses to start on cgroup v1 hosts (`failCgroupV1: true` by default); kubeadm preflight errors on `init`/`join`/`upgrade` | move every Linux node image to cgroup v2 (`stat -fc %T /sys/fs/cgroup` prints `cgroup2fs`); `failCgroupV1: false` only as a dated stopgap |
| 1.35 -> 1.40 | kube-proxy `ipvs` mode deprecated in 1.35, removal planned for 1.40 | switch to `nftables` (GA 1.33, kernel 5.13+) or `iptables`, one node pool at a time; retest NodePorts, `externalTrafficPolicy: Local` and session affinity |
| to 1.37 | core HPA can scale to zero (beta, default on) with an object/external metric | decide whether KEDA is still needed per workload; HTTP still needs a buffering layer at zero |
| to 1.38 | removed feature gates for long-GA features (e.g. `NodeSwap`, `DynamicResourceAllocation`, `PodSchedulingReadiness`) | delete them from `--feature-gates` and component configs, or components fail to start |
| to 1.38 | `metrics.k8s.io/v1alpha1` and `apidiscovery.k8s.io/v2beta1` removed; kubectl stops reading `/openapi/v2`; `KUBECTL_*_WEBSOCKETS` opt-outs gone; kuberc `name` allowlist key gone | grep scripts, CI images and old clients; move to `metrics.k8s.io/v1` |
| any | add-ons tested against older minors (KEDA 2.21 lists 1.34-1.36) | read each add-on's support matrix; upgrade or accept the gap knowingly |

## 7. Day-2 hygiene that keeps upgrades boring
- Everything deployed from git (no hand-made objects): `kubectl get all -A` should not surprise anyone.
- CI renders every chart/overlay and runs kubeconform + pluto against the next minor, so removals show up months early.
- Every workload: 2+ replicas or documented as single; PDB; requests; readiness probes.
- Node images rotated at least monthly (security patches) with the same drain machinery, so the upgrade path is exercised constantly.
- Track versions in one place (cluster, add-ons, charts) and alert when support ends within 60 days.
- Certificates: kubeadm rotates control-plane certs on upgrade; clusters that never upgrade hit cert expiry after a year.
