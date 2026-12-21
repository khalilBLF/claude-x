# Networking and storage

> Read when: Services and EndpointSlices behave oddly, designing Gateway API resources, migrating off ingress-nginx, writing NetworkPolicies, DNS latency or failures, choosing a service mesh, CSI and StorageClasses, StatefulSets, PVC resizing, snapshots and backups (Velero), kube-proxy modes. Verified: 2026-12-21 (Gateway API v1.6 post, Ingress2Gateway 1.0 post, ingress-nginx migration post, virtual IPs reference).

## 1. Services: what actually happens
- A Service selects pods by labels; EndpointSlices list ready pod IPs. Readiness controls membership: a pod that is Running but not Ready gets no traffic.
- `type: LoadBalancer` per Service is expensive and slow to provision; use one Gateway (or ingress controller) for HTTP and keep LoadBalancer Services for L4 protocols.
- `externalTrafficPolicy: Local` preserves the client IP and avoids an extra hop but only nodes with a ready pod pass LB health checks: pair it with spread across nodes.
- `internalTrafficPolicy: Local` and topology-aware routing (`trafficDistribution: PreferClose` on the Service) keep traffic in-zone: lower latency and cross-zone cost, at the price of uneven load when zones are unbalanced.
- Headless Service (`clusterIP: None`) for StatefulSets and client-side load balancing (gRPC): DNS returns pod IPs.
- gRPC and HTTP/2 keep long connections: kube-proxy balances connections, not requests. Use a Gateway/mesh with L7 balancing or client-side balancing, otherwise new pods get no load after a scale-up.

## 2. Gateway API design
Resources (verified channel status 2026): `GatewayClass` (controller), `Gateway` (listeners: ports, hostnames, TLS), `HTTPRoute`, `GRPCRoute`; since v1.5 also standard: `ListenerSet` (let app teams add listeners/certs to a shared Gateway), `TLSRoute`, HTTPRoute CORS filter, client certificate validation, `ReferenceGrant`; since v1.6 `TCPRoute`/`UDPRoute` at `v1` (their `v1alpha2` is deprecated: update manifests). From v1.6 new experimental resources live in a separate group, `gateway.networking.x-k8s.io`, with an `X` prefix (e.g. `XBackend`), and are renamed into the standard group when they graduate: anything you build on an `X*` kind will need a migration.

Ownership model:
| Role | Owns | Typical namespace |
|---|---|---|
| Infra/platform | GatewayClass, Gateway, wildcard certs, `allowedRoutes` | `gateway-system` |
| App team | HTTPRoute/GRPCRoute, backend Services, `ReferenceGrant` for cross-namespace backends | app namespace |

Rules:
1. `allowedRoutes.namespaces.from: Selector` with a label, not `All`, on shared internet-facing Gateways.
2. Cross-namespace references (route -> Service in another namespace, Gateway -> Secret) need a `ReferenceGrant` in the target namespace; without it the route shows `ResolvedRefs: False`.
3. Debug from status, not logs: `kubectl get httproute shop -o jsonpath='{.status.parents[*].conditions}'` (Accepted, ResolvedRefs, programmed state on the Gateway).
4. Install the CRDs from the Gateway API release that your controller supports (standard channel unless you need experimental), and upgrade CRDs before the controller.
5. Canary and blue/green are first-class: weighted `backendRefs`; header-based routing via `matches.headers`.

## 3. Leaving ingress-nginx (retired March 2026)
1. Inventory: `kubectl get ingress -A -o yaml` and every `nginx.ingress.kubernetes.io/*` annotation in use (rewrite-target, auth-url, snippets, rate limits, CORS, canary).
2. Pick the target: a Gateway API implementation (Envoy Gateway, Cilium, Istio, NGINX Gateway Fabric, Traefik, cloud gateways) or, if you must keep the Ingress API, a maintained Ingress controller.
3. Convert with `ingress2gateway` (1.0, March 2026: 30+ ingress-nginx annotations translated, warnings for the rest) as a draft. Replicate or consciously drop the behaviours ingress-nginx applied silently, because clients depend on them: regex paths are prefix matches and case-insensitive; `use-regex` on one Ingress turns every path of that host regex, across all Ingresses; `rewrite-target` implies regex; requests missing a trailing slash get redirected to the slash form; URLs are normalized (`/./` dropped, `..` resolved, `//` merged). Then hand-map annotations: rewrites -> `URLRewrite` filter, redirects -> `RequestRedirect`, CORS -> CORS filter, auth -> implementation policy (e.g. SecurityPolicy) or an external auth service, snippets -> no equivalent (rethink).
4. Run both side by side with a second DNS name or weighted DNS; compare status codes, latency and headers; then move the main record; keep the old controller for one rollback window; delete it.
Snippet annotations (`configuration-snippet`, `server-snippet`) were the root of the 2025 ingress-nginx critical CVEs: treat any remaining use as a security finding.

## 4. NetworkPolicy recipes
- Enforced only by a CNI that supports it (Cilium, Calico, Antrea, cloud CNIs in policy mode). Test with a deny that should break something.
- Baseline per namespace: deny all ingress and egress, allow DNS to kube-dns (UDP and TCP 53), then allow explicit app paths.
- Allow from the Gateway: `namespaceSelector` on the gateway namespace label (`kubernetes.io/metadata.name: gateway-system`) plus the controller pod selector.
- Egress to the internet is by CIDR only in core NetworkPolicy; FQDN rules need CNI extensions (CiliumNetworkPolicy `toFQDNs`, Calico).
- Policies are additive (union of allows); there is no deny rule in core API. Cluster-wide guardrails: AdminNetworkPolicy/BaselineAdminNetworkPolicy where your CNI implements them.
- Do not forget: kubelet probes come from the node (usually allowed), webhooks need ingress from the API server, metrics scraping needs ingress from the monitoring namespace.

## 4b. Service proxy mode
| Mode | Status (2026-12) | Pick when |
|---|---|---|
| `nftables` | GA since 1.33; Linux kernel 5.13+ | default for new clusters: incremental rule updates, no full-table rewrites on every endpoint change |
| `iptables` | supported | old kernels, or tools that read iptables rules |
| `ipvs` | deprecated 1.35, removal planned for 1.40; never implemented every Service edge case | nothing new; migrate node pool by node pool |
| CNI kube-proxy replacement (e.g. Cilium eBPF) | per CNI | already on that CNI and its Service features are tested |
Check the live mode: `kubectl -n kube-system get cm kube-proxy -o yaml | grep mode` (or the `KubeProxyConfiguration` your installer renders).

## 5. DNS
- Default `ndots:5` makes `api.stripe.com` try `api.stripe.com.<ns>.svc.cluster.local`, `.svc.cluster.local`, `.cluster.local`, and search domains first: 4-5 lookups x A/AAAA. Fix: trailing dot in config (`api.stripe.com.`), or `dnsConfig.options: [{name: ndots, value: "2"}]`.
- NodeLocal DNSCache cuts latency and conntrack races (UDP DNS drops under load on older kernels).
- CoreDNS replicas scale with nodes (dns-autoscaler); watch `coredns_dns_request_duration_seconds` and SERVFAIL rate.

## 6. Service mesh: when it pays
Use a mesh (Istio ambient, Linkerd, Cilium) when you need at least two of: mTLS with workload identity everywhere, L7 retries/timeouts/circuit breaking without code changes, per-request load balancing for gRPC, uniform golden metrics. Sidecar-less modes (Istio ambient, Cilium) cut per-pod overhead; sidecars give per-workload isolation. A mesh adds upgrade work and a failure domain: one platform owner, staged rollout per namespace.

## 7. Storage
| Setting | Choose | Why |
|---|---|---|
| `volumeBindingMode` | `WaitForFirstConsumer` | volume is created in the zone where the pod schedules; `Immediate` causes unschedulable pods |
| `reclaimPolicy` | `Retain` for data, `Delete` for scratch | `Delete` removes the disk when the PVC goes |
| `allowVolumeExpansion` | `true` | grow PVCs online (filesystem resize may need a pod restart on some drivers) |
| access mode | `ReadWriteOnce` (block), `ReadWriteOncePod` for strict single writer, `ReadWriteMany` only from NFS/EFS/Filestore-class storage | RWX on block storage does not exist |

StatefulSets:
- `podManagementPolicy: Parallel` when members do not need ordered start (faster recovery); `OrderedReady` for primaries that bootstrap replicas.
- `persistentVolumeClaimRetentionPolicy` (`whenDeleted`, `whenScaled`): default `Retain` keeps data after scale-down; set `Delete` only for caches.
- `updateStrategy.rollingUpdate.partition` stages a canary on the highest ordinals.
- `volumeClaimTemplates` are immutable: changing size there does nothing for existing PVCs; patch each PVC, then orphan-delete and recreate the StatefulSet object (`--cascade=orphan`) to update the template.
- Zonal disks pin pods to zones: a zone outage = Pending until the zone returns; HA needs app-level replication across zones.

Backups: VolumeSnapshots (CSI snapshot controller + `VolumeSnapshotClass`) are crash-consistent, not application-consistent: quiesce (pre-hooks) or use the database's own backup. Velero for namespace-level backup/restore; a backup counts only after a restore into a fresh namespace or cluster (`devops-cloud` rule 11).

## 8. Symptom -> first three checks
| Symptom | 1 | 2 | 3 |
|---|---|---|---|
| Service has no endpoints | selector vs pod labels | readiness probe failing | port name/number mismatch (`targetPort`) |
| 502/504 at the gateway after deploy | pod preStop drain (see `kubernetes-production.md`) | backend timeouts vs route timeouts | readiness too optimistic |
| Intermittent DNS timeouts | conntrack/UDP races (NodeLocal DNSCache) | CoreDNS CPU throttling | upstream resolver |
| Pod stuck `ContainerCreating` with volume | `kubectl describe pod` attach/mount events | zone mismatch | RWO volume still attached to old node (wait for detach or force after node is gone) |
| Traffic still goes to old pods with gRPC | long-lived connections | client-side LB / L7 gateway | `maxConnectionAge` on server |
| Cross-namespace route ignored | ReferenceGrant missing | `allowedRoutes` | listener `sectionName` |
