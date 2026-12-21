# Scheduling, resources and autoscaling

> Read when: sizing requests/limits, choosing QoS, pods Pending or evicted, noisy neighbours, priority and preemption, topology spread and affinity, tuning HPA behavior, KEDA ScaledObjects/ScaledJobs, VPA, in-place resize, pod-level resources, Karpenter or Cluster Autoscaler, GPU and batch scheduling. Verified: 2026-12-21 (Kubernetes 1.38 release post, HPA docs, KEDA 2.21.2).

## 1. QoS is decided by your numbers
| Class | Condition | Eviction order under node pressure |
|---|---|---|
| Guaranteed | every container has CPU and memory requests = limits | last |
| Burstable | at least one request or limit set, not Guaranteed | middle, ranked by usage above request |
| BestEffort | nothing set | first |

Consequences that bite:
- Memory is incompressible: exceeding the limit = OOMKill of the container; exceeding the request on a pressured node = eviction candidate. Set memory limit = request for anything stateful or critical.
- CPU is compressible: over the limit = CFS throttling (latency, not death). Many platforms drop CPU limits on latency-sensitive services and keep requests honest; keep limits for batch and untrusted tenants.
- Guaranteed pods with integer CPU requests can get exclusive cores with the static CPU manager policy (latency-critical, NUMA-sensitive work).
- Runtimes must know the limit: JVM (`-XX:MaxRAMPercentage=75`), Node (`--max-old-space-size` below the limit), Go (`GOMEMLIMIT` ~90 % of limit; `GOMAXPROCS` is container-aware since Go 1.25).

Pod-level resources (stable and on by default in 1.38 on Linux): `spec.resources` on the Pod sets a shared CPU/memory/hugepages budget for all containers, so sidecars borrow idle headroom instead of each holding its own padding. In-place resize: container-level GA since 1.35, pod-level resize stable in 1.38 (`kubectl patch pod ... --subresource resize`; the runtime must implement `UpdatePodSandboxResources`, as containerd and CRI-O do). A resize that cannot fit stays `Deferred`/`Infeasible`; check `status.conditions`.

## 2. Sizing method (do this, not guesses)
1. Run with generous requests; collect 7 days of `container_cpu_usage_seconds_total` (rate) and `container_memory_working_set_bytes`.
2. CPU request = p95 of 5-min rate x 1.15-1.3; memory request = max working set x 1.2 (memory is not elastic).
3. Validate under load test at peak RPS; watch `container_cpu_cfs_throttled_periods_total / container_cpu_cfs_periods_total` (> 5-10 % throttled periods on a latency service = raise or remove the CPU limit).
4. Re-check after each major release; VPA in `updateMode: "Off"` gives continuous recommendations without touching pods.

## 3. Placement tools: pick the weakest one that works
| Need | Tool | Note |
|---|---|---|
| spread replicas over zones/nodes | `topologySpreadConstraints` (`maxSkew: 1`, `topologyKey: topology.kubernetes.io/zone`) | add `matchLabelKeys: [pod-template-hash]` so each rollout revision spreads independently |
| keep two services apart/together | pod anti-affinity / affinity | `required...` anti-affinity on hostname with more replicas than nodes = Pending; prefer `preferred...` |
| dedicated nodes (GPU, licensed, tenants) | taint the nodes + tolerations + nodeAffinity | tolerations alone do not attract; affinity alone does not repel |
| protect critical pods | PriorityClass (+ preemption) | user workloads never use `system-*` classes; give batch `preemptionPolicy: Never` |
| headroom for fast scale-up | low-priority "balloon" Deployment | real pods preempt it; the autoscaler adds a node for the evicted balloon |

## 4. HPA in depth
- Formula: `desired = ceil(current * currentMetric / target)`, skipped inside a tolerance band (cluster default 0.1, set by `--horizontal-pod-autoscaler-tolerance`; per-HPA `behavior.scaleUp/scaleDown.tolerance` behind the `HPAConfigurableTolerance` gate, useful for large fleets where 10 % is dozens of pods); CPU utilisation is relative to requests.
- Defaults: scale-up immediate (`selectPolicy: Max` of +100 % or +4 pods per 15 s), scale-down stabilization 300 s at up to 100 % per 15 s. Tune with `behavior`; long scale-down windows for spiky traffic, short for batch drains; `selectPolicy: Disabled` freezes one direction.
- Scale to zero without KEDA (1.37+, beta, on by default): `minReplicas: 0` needs at least one object or external metric (CPU of zero pods does not exist); verify the metric first with `kubectl get --raw /apis/external.metrics.k8s.io/v1beta1/...`. Services do not buffer requests while no pod is ready, so this suits queue consumers, not synchronous HTTP.
- Multiple metrics: HPA takes the max of the proposals; a missing metric blocks scale-down but not scale-up.
- Better signals than CPU: in-flight requests per pod, queue depth per worker, consumer lag. Feed them via Prometheus Adapter or KEDA.
- `minReplicas` >= 2 (3 across zones) for user-facing services; a spike from 1 replica waits for pod start plus image pull.
- Never set `replicas` in the Deployment that GitOps syncs while an HPA owns it.

## 5. KEDA (event-driven, 2.21.2; tested on Kubernetes 1.34-1.36)
```yaml
apiVersion: keda.sh/v1alpha1
kind: ScaledObject
metadata: { name: worker, namespace: jobs }
spec:
  scaleTargetRef: { name: worker }
  minReplicaCount: 0          # scale to zero when the queue is empty
  maxReplicaCount: 50
  cooldownPeriod: 300         # seconds before going back to zero
  triggers:
    - type: rabbitmq
      metadata: { queueName: orders, mode: QueueLength, value: "20" }
      authenticationRef: { name: rabbitmq-auth }
```
- KEDA creates and owns an HPA for 1..N; it handles 0 <-> 1 itself. Do not also create an HPA for the same target.
- Scale-to-zero means the first message waits for a cold pod: fine for queues, wrong for synchronous HTTP unless you add the KEDA HTTP add-on or accept latency.
- `ScaledJob` for long, non-interruptible work: one Job per message batch, no mid-task scale-down kills.
- Credentials via `TriggerAuthentication` with workload identity, not secrets in metadata.

## 6. VPA and in-place resize
- VPA modes: `Off` (recommend only, safe everywhere), `Initial` (apply at pod creation), `Recreate`/`Auto` (evicts pods to apply), `InPlaceOrRecreate` where supported (uses in-place resize first).
- Do not run VPA in an applying mode and HPA on CPU/memory for the same workload: they fight. HPA on custom metrics + VPA on resources is fine.
- `resizePolicy` per resource: `NotRequired` (default) vs `RestartContainer` (for memory in runtimes that size heaps at boot, like the JVM).

## 7. Node autoscaling
| | Cluster Autoscaler | Karpenter |
|---|---|---|
| Model | scales node groups you predefine | provisions right-sized nodes from NodePool constraints |
| Speed | node group ASG speed | usually faster, picks instance types per pending pods |
| Consolidation | scale-down of underused nodes | consolidation (replace/merge), drift replacement, expiry |
| Watch | `--scale-down-utilization-threshold` (0.5 default) | `disruption.budgets`, `consolidateAfter`, `expireAfter` |

Both only react to Pending pods caused by requests: no requests = no scale-up. Both evict to consolidate: PDBs and `karpenter.sh/do-not-disrupt: "true"` (Karpenter) or `cluster-autoscaler.kubernetes.io/safe-to-evict: "false"` protect pods that must not move. Spot capacity: diversify instance types, handle the 2-minute interruption with graceful shutdown under the notice.

## 8. Batch, GPU and fairness
- Kueue for queueing, quotas and fair sharing of batch/ML jobs across teams; JobSet for multi-pod training; `podFailurePolicy` to stop retrying non-retriable exits.
- GPUs: Dynamic Resource Allocation is the current path. Stable in 1.38: partitionable devices (a driver advertises overlapping partitions such as on-demand MIG slices; the scheduler never hands out two that conflict), consumable capacity (independent claims, even across namespaces, each take a share of one device), device binding conditions (binding waits until a fabric-attached device reports ready). Your vendor's DRA driver must implement them; classic device plugins (`nvidia.com/gpu: 1`) still work. Taint GPU nodes so CPU pods never land there.
- Workload-aware (gang) scheduling core moved to beta in 1.38: all-or-nothing placement for distributed jobs; until your cluster has it, Kueue/Volcano provide gang semantics.

## 9. Symptom -> first three checks
| Symptom | 1 | 2 | 3 |
|---|---|---|---|
| Pending: `Insufficient cpu` | sum of requests vs allocatable | autoscaler logs / NodePool limits | quota in namespace |
| Pending: `didn't match pod topology spread` | `whenUnsatisfiable: DoNotSchedule` with too few zones | node labels | replicas vs zones |
| Evicted pods | node `MemoryPressure`/`DiskPressure` | BestEffort/Burstable QoS | ephemeral-storage requests and log volume |
| HPA stuck at max | target set too low vs real capacity | downstream bottleneck (DB) | metric includes unready pods |
| HPA never scales down | one metric missing | stabilization window | `minReplicas` |
| Karpenter churns nodes | consolidation too eager | PDBs missing | `expireAfter` too short |
