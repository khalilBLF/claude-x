# Kubernetes manifests for production

> Read when: writing or reviewing Deployment/StatefulSet/Job/CronJob YAML, Helm charts or Kustomize overlays; pods restarting, 502s during deploys, OOMKilled, throttling, stuck node drains, HPA not scaling; hardening a namespace. Verified: 2026-12-19.

`MODULE.md` says when Kubernetes is worth it at all. This file is what a production-grade manifest must contain and the failure modes behind most incidents. Check the cluster version first (`kubectl version`); managed clusters lag upstream by several minors. For cluster-level work (autoscalers, Gateway API, NetworkPolicy, storage, RBAC, Helm/GitOps, upgrades) open domain `kubernetes-platform`; this file stays the per-app manifest baseline.

## 1. The ten fields every Deployment needs
| Field | Value to start from | Why |
|---|---|---|
| `image` | immutable tag or `@sha256:` digest, never `latest` | `latest` (or no tag) also switches `imagePullPolicy` to `Always`; two pods can run different code |
| `resources.requests` cpu/memory | measured p95 usage plus headroom | the scheduler and the HPA work only from requests; no requests = noisy-neighbour roulette |
| `resources.limits.memory` | equal to the memory request for critical services | memory over the limit is an OOM kill; equal values avoid eviction surprises |
| `resources.limits.cpu` | often omit for latency-sensitive services, or set well above the request | CPU limits are enforced by throttling per period: p99 spikes with low average CPU (`../performance/capacity-and-tail-latency.md`) |
| `readinessProbe` | cheap endpoint that says "I can take traffic now" | gates Service endpoints during start, deploy and overload |
| `livenessProbe` | only detects a wedged process; never checks the DB or other services | a dependency outage must not restart every pod at once |
| `startupProbe` | for apps with slow boot (JVM, migrations, model loading) | keeps liveness from killing a pod that is still starting |
| `securityContext` | non-root, no privilege escalation, drop ALL capabilities, RuntimeDefault seccomp, read-only root FS | meets the Pod Security "restricted" profile |
| `replicas` + PodDisruptionBudget | >= 2 replicas, PDB `maxUnavailable: 1` | one replica plus a strict PDB blocks node drains and cluster upgrades forever |
| `topologySpreadConstraints` | spread across zones/nodes | two replicas on one node is one failure |

## 2. Zero-downtime deploys and shutdown
- Order on pod deletion: the pod is removed from Service endpoints *while* it receives SIGTERM; load balancers and kube-proxy learn about it a moment later. Without a pause, in-flight and new requests hit a closing server: 502s on every rollout.
- Fix: a `preStop` hook that sleeps a few seconds (exec `sleep 5`, or the built-in sleep action where the cluster supports it), then the app handles SIGTERM by stopping accept, draining in-flight requests and exiting.
- `terminationGracePeriodSeconds` (default 30) must exceed preStop sleep + longest request/job drain; otherwise the kubelet sends SIGKILL.
- The process must be PID 1 that receives the signal: exec-form `CMD ["node","server.js"]`, not `npm start` or `sh -c` (they swallow SIGTERM unless an init like `tini` forwards it).
- Rolling update defaults are 25 % `maxUnavailable` / 25 % `maxSurge`; for small replica counts set `maxUnavailable: 0` and `maxSurge: 1` so capacity never drops.
- `minReadySeconds` stops a crash-looping new version from replacing healthy pods too fast; pair with `progressDeadlineSeconds` and a rollout check in CI (`kubectl rollout status deploy/x --timeout=5m`).

## 3. Probes that do not cause outages
| Mistake | Effect | Fix |
|---|---|---|
| Liveness = readiness endpoint that queries the DB | DB blip restarts the whole fleet, which then stampedes the DB | liveness: in-process check only; readiness may check critical deps, with a cache |
| `initialDelaySeconds` guessed for slow boots | restart loop under load or on a cold node | `startupProbe` with `failureThreshold x periodSeconds` > worst boot |
| Timeout 1 s on a GC-heavy app | false failures under load | `timeoutSeconds` 2-5, `failureThreshold` 3+ |
| Probe through an auth middleware or rate limiter | 401/429 = "unhealthy" | dedicated unauthenticated health route on an internal port |

## 4. Autoscaling
- HPA on CPU utilization computes against *requests*: no CPU request, no scaling. Scale on a signal that leads latency (requests in flight, queue depth) when CPU is not the bottleneck.
- Set `minReplicas` >= 2 for anything user-facing; scaling from 1 under a spike is too slow.
- Add `behavior.scaleDown.stabilizationWindowSeconds` so the fleet does not flap.
- Vertical changes: in-place pod resize is stable since Kubernetes 1.35, so CPU/memory of running pods can change without a restart where the cluster and runtime support it; plan for the old restart path on older clusters.
- Cluster autoscaler or Karpenter only add nodes for pods that are Pending because of requests: again, requests must be real.

## 5. Sidecars, Jobs and CronJobs
- Native sidecars (stable since 1.33): declare them under `initContainers` with `restartPolicy: Always`. They start before app containers, keep running, and no longer keep a Job from completing. Replace hand-rolled "kill the proxy when done" scripts.
- Jobs: set `backoffLimit`, `activeDeadlineSeconds` and `ttlSecondsAfterFinished`; make the work idempotent because retries re-run it.
- CronJobs: `concurrencyPolicy: Forbid` for jobs that must not overlap, `startingDeadlineSeconds` so a missed window does not fire a burst later, explicit `timeZone`.

## 6. Security baseline (namespace and pod)
- Label namespaces with Pod Security Admission: `pod-security.kubernetes.io/enforce: restricted` (or `baseline` for legacy workloads, with `warn: restricted` to see the gap).
- Restricted means: `runAsNonRoot: true`, `allowPrivilegeEscalation: false`, `capabilities.drop: ["ALL"]` (only `NET_BIND_SERVICE` may be added), `seccompProfile.type: RuntimeDefault`, no hostPath, host network, host PID/IPC or privileged containers.
- `automountServiceAccountToken: false` unless the pod calls the Kubernetes API; one ServiceAccount per app with the smallest Role.
- Secrets are base64, not encrypted: enable encryption at rest in the cluster, restrict `get/list secrets` in RBAC, prefer an external secret store (External Secrets, CSI driver) for rotation.
- NetworkPolicy: start with default-deny ingress per namespace, then allow the paths you need. It only works if the CNI enforces policies.
- Images: pull from a registry you control or mirror; scan and sign in CI; admission policies (Kyverno, Gatekeeper, ValidatingAdmissionPolicy) to block `latest`, root and privileged pods.

## 7. Stateful workloads
- Prefer a managed database. If you run one in the cluster: StatefulSet, PVC with the right StorageClass (`reclaimPolicy: Retain` for data), anti-affinity across zones, backups tested by restore (`MODULE.md` rule 11).
- A PVC bound to a zonal disk pins the pod to that zone: zone outage = pod Pending.

## 8. Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| 502/503 during every deploy | preStop sleep and SIGTERM handling | readinessProbe present | `maxUnavailable` vs replicas |
| `OOMKilled` | memory limit vs real peak (`kubectl top`, metrics) | runtime heap flags vs container limit | memory leak (`../debugging/hard-bugs.md`) |
| `CrashLoopBackOff` | `kubectl logs --previous` | liveness/startup probe timing | missing env/secret/configmap key |
| Pods Pending | `kubectl describe pod` events: requests too large, taints, PVC zone | quota/LimitRange in namespace | node autoscaler limits |
| Node drain stuck | PDB with 1 replica / `minAvailable: 100%` | pods without controller | finalizers on PVCs |
| HPA shows `<unknown>` | metrics-server running | CPU requests set | custom metrics adapter |
| Latency spikes, CPU looks low | CPU throttling (`container_cpu_cfs_throttled_periods_total`) | GC pauses | noisy neighbour on node |

## 9. Verify without a cluster
- Schema: `kubeconform -strict -summary` on rendered manifests (`helm template` / `kustomize build` first).
- Policy: `kube-linter lint`, or Kyverno CLI against your policies; Trivy `config` scan for misconfigurations.
- With a cluster: `kubectl apply --dry-run=server`, then `kubectl rollout status` and `kubectl get events --sort-by=.lastTimestamp` after deploy.
- No cluster in the sandbox: report NOT_RUN(unavailable) for server-side checks; do not claim the rollout works from a schema pass.

## Sources
- Kubernetes, Sidecar containers (stable since v1.33): https://kubernetes.io/docs/concepts/workloads/Pods/sidecar-containers/
- Kubernetes blog, in-place pod resize GA in 1.35: https://kubernetes.io/blog/2025/12/19/kubernetes-v1-35-in-place-pod-resize-ga
- Kubernetes, Pod Security Standards: https://kubernetes.io/docs/concepts/security/pod-security-standards/
- Kubernetes v1.33 release: https://kubernetes.io/blog/2025/04/23/kubernetes-v1-33-release/
- Go blog, CFS quota and GOMAXPROCS in containers: https://go.dev/blog/container-aware-gomaxprocs
