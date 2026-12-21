# Production triage, kernel limits and nginx proxy traps

> Read when: a Linux server is slow, hangs, kills processes, drops connections or logs "Too many open files", "table full", "No space left", "Cannot assign requested address"; nginx returns 413/502/504 or loses headers; tuning limits (fd, tasks, conntrack, ports, backlog) or sysctls for a busy service. Verified: 2026-12-19.

## 1. First minute, in this order
Each line rules a whole class in or out before you read any app log.
1. `uptime` (load trend 1/5/15), `dmesg -T | tail -30` and `journalctl -k -p warning -b` (OOM kills, disk resets, conntrack, segfaults).
2. `cat /proc/pressure/{cpu,memory,io}`: PSI. `some avg10` = share of time at least one task waited; `full` = all non-idle tasks stalled. Memory `full` above a few percent is user-visible slowness even when `free` looks fine.
3. `vmstat 1 5`: `r` above core count = CPU saturation; `si`/`so` non-zero = swapping; `wa` high = I/O wait; `b` = tasks in D state.
4. `free -m`: read `available`, not `free` (page cache is reclaimable).
5. `iostat -xz 1 3`: per-device `r_await`/`w_await` and `aqu-sz`; `%util` near 100 on an SSD/NVMe is not saturation by itself (parallel queues), on a single HDD it is.
6. `ss -s` and `ss -tan state time-wait | wc -l`; `nstat -az TcpExtListenOverflows TcpExtListenDrops`.
7. `systemctl --failed`, `systemd-cgtop` (which unit eats CPU/RAM/IO), then `top`/`pidstat 1`.

Linux load average counts tasks in uninterruptible sleep (D state), so high load with idle CPUs means blocked I/O (dying disk, hung NFS/SMB mount, saturated cloud volume), not CPU.

## 2. Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| "No space left on device", `df -h` shows space | `df -i` (inodes: mail spools, cache dirs, session files) | deleted-but-open files: `lsof +L1` (restart or truncate the holder) | ZFS/btrfs quota or snapshot usage; root-reserved blocks on ext4 |
| "Too many open files" | `grep 'open files' /proc/<pid>/limits` | unit `LimitNOFILE=` (`systemctl show -p LimitNOFILE <unit>`) | fd leak: `ls /proc/<pid>/fd | wc -l` growing over time |
| Process vanished, no app error | `journalctl -k -g 'Killed process'` (kernel OOM) | `journalctl -u systemd-oomd` / `oomctl` (pressure-based kill) | `systemctl status <unit>` shows `oom-kill` = its own `MemoryMax=` hit |
| Random drops/timeouts under load, logs `nf_conntrack: table full` | `cat /proc/sys/net/netfilter/nf_conntrack_{count,max}` | raise `nf_conntrack_max` (and the hash size) with RAM in mind | `notrack` for high-volume stateless flows (DNS servers, UDP metrics) |
| Outbound connects fail: `EADDRNOTAVAIL`, "Cannot assign requested address" | TIME_WAIT count to one upstream `ip:port` | `ip_local_port_range` (default 32768-60999, about 28k ports per destination) | missing keep-alive pooling to the upstream (section 4) |
| New connections refused or slow only at peaks | `ss -ltn`: `Recv-Q` near `Send-Q` on the listener = accept queue full | `ListenOverflows` rising | app backlog and `net.core.somaxconn` (4096 default since kernel 5.4); nginx `listen ... backlog=` |
| `fork: Resource temporarily unavailable` | `systemctl show -p TasksMax,TasksCurrent <unit>` | `ulimit -u` for the user | thread leak (JVM/Node workers): count `/proc/<pid>/task` |
| Everything slow, load high, CPU idle | `ps -eo state,pid,cmd | grep '^D'` | `dmesg` for I/O errors, `smartctl -a` | stuck network mount: `mount -t nfs,nfs4,cifs`, `x-systemd.automount` + timeouts |
| File watcher errors (`ENOSPC` from inotify) | `sysctl fs.inotify.max_user_watches` | count watchers per process | raise in `/etc/sysctl.d/` (dev boxes, sync tools) |
| Search/OpenSearch/Elasticsearch fails at boot check | `sysctl vm.max_map_count` | needs 262144 | set in `/etc/sysctl.d/`, not at runtime only |

## 3. Memory, cgroups and the OOM killer
- systemd services live in cgroup v2. `MemoryHigh=` throttles and reclaims before `MemoryMax=` kills: set High around 85-90% of Max so a leak shows as slowness and PSI before a kill. Counters: `/sys/fs/cgroup/system.slice/<unit>.service/memory.events` (`high`, `max`, `oom_kill`).
- Protect the way back in, not the app: `OOMScoreAdjust=-900` for `sshd` is reasonable; never give a leaking app `-1000` (the kernel then kills everything else).
- `vm.overcommit_memory=2` (strict) makes fork-heavy or large-mapping software fail spuriously; Redis asks for `1` so background saves can fork. Leave the default `0` unless a vendor documents otherwise.
- A container's limit is a cgroup limit too: an OOM inside Docker shows in the host kernel log with the container's cgroup path.

## 4. nginx as a reverse proxy: traps that tests do not catch
Stable is 1.30.x, mainline 1.31.x (verified 2026-12). Always read the effective config: `nginx -T` (full merged config), then `nginx -t`.

| Trap | What happens | Do this |
|---|---|---|
| `add_header` at an inner level | Headers are inherited only if the current level defines none, so one `add_header` in a `location` silently drops server-level HSTS/CSP | nginx 1.29.3+ (so 1.30 stable): `add_header_inherit merge;` at `http`; older: one `include` snippet repeated at each level. Add `always` so 4xx/5xx carry them |
| `location /static { alias /srv/static/; }` | Off-by-slash: `/static../app/.env` maps outside the folder | Location and alias both end in `/`, or `location = /file` for one file; prefer `root` when the path matches |
| `proxy_pass http://up/;` vs `http://up;` | With a URI part, the matched location prefix is replaced; without, the original URI passes unchanged; with a variable, nothing is replaced | Decide per location; test `curl -v` against both `/api` and `/api/x` |
| Hostname in `proxy_pass` / `upstream` | Resolved once at start; a cloud LB or container IP change breaks until reload | 1.27.3+ open source: `upstream { zone z 64k; server host resolve; }` plus `resolver`; or `resolver` + variable in `proxy_pass` |
| Upstream keep-alive | Since 1.29.7 (in 1.30): `proxy_http_version` defaults to 1.1, `Connection` is no longer sent, `keepalive` is on with 32 idle connections per worker | On 1.30+ remove the old `proxy_http_version 1.1; proxy_set_header Connection "";` boilerplate only if you like; on older versions keep it, or each request burns an ephemeral port |
| Client IP | `set_real_ip_from 0.0.0.0/0` lets any client forge `X-Forwarded-For` and bypass IP allowlists and rate limits | List only your load balancer/CDN ranges; `real_ip_recursive on` |
| Uploads fail with 413 | `client_max_body_size` defaults to 1m | Set per location that takes uploads, not globally huge |
| SSE/streaming arrives in bursts | Response buffering | `proxy_buffering off` on that location, or the app sends `X-Accel-Buffering: no` |
| WebSockets drop after 60 s | `proxy_read_timeout` default 60s; missing `Upgrade` headers | `proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection $connection_upgrade;` (map), longer read timeout, app pings |
| 502 `connect() failed (111)` / 504 `upstream timed out` | Upstream not listening on that address (IPv4 vs `::1`), or slow | `ss -ltnp` on the upstream; match `localhost` resolution; set timeouts per route, not 600 s globally |
| `worker_connections` reached | Each proxied request holds two fds (client + upstream) | `worker_rlimit_nofile` at least 2x `worker_connections`, and the unit's `LimitNOFILE` above that |
| `if` inside `location` | Only `return`/`rewrite ... last` are safe there; other directives behave unexpectedly | `map` + `return`, or separate locations |

Gixy (`gixy /etc/nginx/nginx.conf`) checks many of these statically; run it in CI on config repos.

## 5. Limits: where they are set and how to raise them safely
| Limit | Where | Note |
|---|---|---|
| Open files per service | unit `LimitNOFILE=` | systemd keeps the soft limit low for `select()` compatibility (`select` breaks above fd 1023); the hard limit defaults to 524288. Raise the soft value only for software that uses `poll`/`epoll` |
| Tasks per service | unit `TasksMax=`, `DefaultTasksMax=` | thread-heavy runtimes hit it before RAM |
| Conntrack | `net.netfilter.nf_conntrack_max` | each entry costs kernel memory; only matters when the host tracks connections (firewall, Docker NAT) |
| Ephemeral ports | `net.ipv4.ip_local_port_range` | widen only with keep-alive fixed first; exclude ports your own services listen on (`ip_local_reserved_ports`) |
| Accept backlog | `net.core.somaxconn` + the app's `listen()` backlog | the smaller wins |
| TIME_WAIT reuse | `net.ipv4.tcp_tw_reuse` (default 2 = loopback only) | `tcp_tw_recycle` was removed in kernel 4.12: a config that sets it fails to apply that line |

Rules for sysctls: one file in `/etc/sysctl.d/90-local.conf` with a comment per key saying why; apply with `sysctl --system` and read back each key; many `net.*` keys are per network namespace, so a container does not inherit host tuning. Strict `rp_filter=1` drops replies on asymmetric or policy-routed paths (multi-homed hosts, some WireGuard setups): use loose mode `2` there.

## 6. Root scripts run by timers or cron
- `set -euo pipefail`; guard every destructive path with `${DIR:?}` so an empty variable cannot turn `rm -rf "$DIR/"` into `rm -rf /`.
- Prevent overlap: `flock -n /run/lock/<job>.lock <cmd>` (or a systemd service, which never runs twice at once).
- `mktemp -d` plus `trap 'rm -rf "$tmp"' EXIT`; never fixed names in `/tmp` (symlink races).
- cron has a minimal `PATH` and no user environment; systemd timers log to the journal and support `Persistent=`, `RandomizedDelaySec=` and `OnFailure=` alerts: prefer them.
- `shellcheck` every script; quote every expansion.

## 7. Evidence to hand over from the sandbox
When the server is not reachable, give the user the exact command and what a healthy result looks like (for example `nstat -az TcpExtListenOverflows` stays at 0 under load; `nginx -T | grep -n add_header` shows HSTS in every server block that serves HTML), and mark the check `NOT_RUN(unavailable)` until they paste the output.

## Sources
- nginx headers module (`add_header` inheritance, `add_header_inherit` 1.29.3, `always`): https://nginx.org/en/docs/http/ngx_http_headers_module.html
- nginx upstream module (`resolve` in open source since 1.27.3, keep-alive defaults since 1.29.7): https://nginx.org/en/docs/http/ngx_http_upstream_module.html ; changelog: https://nginx.org/en/CHANGES-1.30 ; versions: https://nginx.org/en/download.html
- Gixy alias traversal check (facts only): https://gixy.getpagespeed.com/checks/alias-traversal/
- systemd.exec (LimitNOFILE hard default 524288, `select()` above 1023): https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html
- systemd credentials (why environment variables are wrong for secrets): https://systemd.io/CREDENTIALS/
