# systemd service engineering

> Read when: writing or reviewing a `.service`/`.timer`/`.socket` unit, a service that will not start, restarts in a loop, dies on stop, loses secrets, hits OOM, or a timer that runs at the wrong time; migrating SysV `/etc/init.d` scripts; hardening a unit past a checklist. Containers on Kubernetes: `../kubernetes-platform/MODULE.md`. Verified: 2026-12-19.

## 1. Version facts that change advice (verified 2026-12)
| Fact | Consequence |
|---|---|
| systemd 258 dropped cgroup v1 and needs kernel >= 5.4 | Old tuning in `/sys/fs/cgroup/memory/...` paths is dead; use unit properties |
| systemd 260 (2026-03) removed SysV init script support; minimum kernel 5.10 | `/etc/init.d/foo` no longer becomes a service: write a native unit before the distro upgrade |
| 260 adds `MemoryTHP=` (per-service transparent huge pages) and `CPUSchedulingPolicy=ext` (sched_ext) | Per-unit THP off for databases that ask for it, instead of a global sysctl |
| `RestartSteps=`/`RestartMaxDelaySec=` (254+) | Exponential restart backoff without wrapper scripts |
| Credentials (`LoadCredential=`, `systemd-creds`) | Secrets without `Environment=` |
Debian 13 ships systemd 257; check `systemctl --version` before using a directive, and `systemd-analyze verify` flags unknown ones.

## 2. Pick `Type=` on purpose
| Type | Started when | Use for |
|---|---|---|
| `exec` | the binary was executed | Default choice: `systemctl start` fails if the binary, user or working dir is wrong (`simple` reports success anyway) |
| `notify` / `notify-reload` | the service sends `READY=1` | Daemons with slow warm-up that support sd_notify (dependents wait for real readiness) |
| `oneshot` (+ `RemainAfterExit=yes` for state) | main process exited | Setup steps, timer jobs |
| `forking` | parent exited | Legacy daemons only; set `PIDFile=` |
| `simple` | right after fork | Only when nothing depends on readiness |
Never start a daemon in the background inside `ExecStart` (`cmd &`, `nohup`, a script that forks and exits): systemd loses the main PID, kills the rest at the end of the start, or marks a dead service active.

## 3. Ordering is not requirement
- `Wants=`/`Requires=` pull units in; `After=`/`Before=` only order. `Requires=db.service` without `After=db.service` starts both in parallel.
- `BindsTo=` stops you when the other unit stops (devices, mounts); `PartOf=` propagates stop/restart only.
- Network: `Wants=network-online.target` + `After=network-online.target`, and the backend's wait-online service enabled (`systemd-networkd-wait-online` or `NetworkManager-wait-online`), otherwise "online" means nothing. Better: make the daemon retry its connections.
- Mounts: `RequiresMountsFor=/srv/data` instead of guessing mount unit names.
- Check: `systemctl list-dependencies x`, `systemd-analyze critical-chain x.service`.

## 4. Restart without hammering
```ini
[Unit]
StartLimitIntervalSec=10min
StartLimitBurst=10
OnFailure=notify-failure@%n.service     # alert when it finally gives up
[Service]
Restart=on-failure
RestartSec=5s
RestartSteps=5
RestartMaxDelaySec=5min                 # 5s, ~11s, ~26s ... up to 5 min
RestartPreventExitStatus=78             # config error: retrying will not help
```
- Built-in start limit is 5 starts per 10 s, then the unit is `failed` until `systemctl reset-failed`: a crash loop with the default `RestartSec=100ms` hits it in one second and stays down. Set a real `RestartSec`, a wider window and an `OnFailure=` alert.
- `Restart=always` also restarts clean exits: right for long-running daemons, wrong for jobs.
- `OOMPolicy=stop|kill` puts the unit in `oom-kill` state so `Restart=` applies; `continue` (default for `Delegate=` units) leaves a half-dead service running.

## 5. Stop cleanly
- `systemctl stop` sends `KillSignal=` (SIGTERM) to the whole cgroup (`KillMode=control-group`, keep it), waits `TimeoutStopSec=` (manager default, usually 90 s), then SIGKILL.
- Set `TimeoutStopSec=` to the real drain time (in-flight requests, queue acks, telemetry flush) plus margin; a database may need minutes, a stateless API 15-30 s.
- `ExecReload=/bin/kill -HUP $MAINPID` only if the daemon reloads on HUP; otherwise no reload line, so `reload` fails loudly instead of doing nothing.
- `KillMode=process`/`none` leave children running across restarts: avoid (`none` is deprecated).

## 6. Secrets: credentials, not environment
```bash
sudo systemd-creds encrypt --name=dbpass /root/dbpass.txt /etc/credstore.encrypted/dbpass
shred -u /root/dbpass.txt
```
```ini
[Service]
LoadCredentialEncrypted=dbpass:/etc/credstore.encrypted/dbpass
ExecStart=/opt/app/bin/app --db-password-file=%d/dbpass
```
- The service reads `$CREDENTIALS_DIRECTORY/dbpass` (`%d` in the unit). Encryption is AES-256-GCM with a key from the TPM2, `/var/lib/systemd/credential.secret`, or both (default when both exist), so the file only decrypts on that machine and install.
- Better than `Environment=`/`EnvironmentFile=`: not inherited by children, not world-readable like unit files, kept in non-swappable memory, released on stop, invisible to other services with mount namespacing. Limit: 1 MB of credentials per service.
- `SetCredential=` puts plaintext in a world-readable unit: public data only. `SetCredentialEncrypted=` embeds ciphertext and is fine.
- Credentials imply `Type=exec` semantics at start: a missing credential fails the start visibly.

## 7. Sandbox by score, then by breakage
Start from this, then run `systemd-analyze security app.service` (aim for the "OK" band or better on network daemons) and loosen only what the service proves it needs:
```ini
DynamicUser=yes                 # or a fixed User= when files must persist with stable ownership
StateDirectory=app              # /var/lib/app owned by the service user; no ExecStartPre mkdir/chown
CacheDirectory=app
LogsDirectory=app
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
NoNewPrivileges=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
RestrictNamespaces=yes
LockPersonality=yes
SystemCallArchitectures=native
SystemCallFilter=@system-service
CapabilityBoundingSet=
AmbientCapabilities=CAP_NET_BIND_SERVICE   # only if it binds < 1024 as non-root
```
Breakage map (what experts know before the 2 a.m. page):
| Directive | Breaks |
|---|---|
| `MemoryDenyWriteExecute=yes` | JIT runtimes: Node.js/V8, JVM, .NET, LuaJIT, PCRE JIT |
| `PrivateDevices=yes` | GPU, serial, USB access (Coral, CUDA, UPS on USB) |
| `RestrictAddressFamilies` without `AF_NETLINK` | Tools that enumerate interfaces |
| `ProtectSystem=strict` | Any write outside `ReadWritePaths=`/`*Directory=` |
| `DynamicUser=yes` | Files that must keep one owner across reinstalls; NSS lookups of the user name by other services |
| `SystemCallFilter=@system-service` | Rare syscalls (some profilers, `io_uring` users): add the group the journal names |
Debug a denial: `journalctl -u app -b` (EPERM/SIGSYS), then `SystemCallLogging=` or loosen one directive at a time.

## 8. Resources: throttle before kill
| Property | Effect | Use |
|---|---|---|
| `MemoryHigh=` | Reclaim/throttle above the value | Set ~80-90% of `MemoryMax` so the service slows instead of dying |
| `MemoryMax=` | Hard cap, OOM kill inside the unit | Protect the host from one leaky service |
| `CPUQuota=200%` | At most 2 CPUs | Batch jobs on shared boxes |
| `CPUWeight=`/`IOWeight=` | Relative share under contention | Keep interactive services ahead of backups |
| `TasksMax=` | Process/thread cap | Fork bombs, runaway workers |
Watch live with `systemd-cgtop`; put backups and builds in their own slice (`Slice=batch.slice`) with low weights.

## 9. Timers that do what you think
```ini
[Timer]
OnCalendar=*-*-* 03:30:00
Persistent=true            # run at boot if missed during a power cut
RandomizedDelaySec=15min   # do not stampede the NAS/API with every host at 03:30
AccuracySec=1min           # default; lower only if minute precision matters
```
- `systemd-analyze calendar '*-*-* 03:30:00' --iterations=3` shows the next runs, in local time unless the spec ends with a zone (`Europe/Paris`, `UTC`).
- A timer will not start its service while the previous run is still active: no overlap by construction, but a hung run blocks all later ones; give the job `TimeoutStartSec=` (oneshot) and alert on it.
- Dead-man check: `OnSuccess=` a unit that pings your monitor, and `OnFailure=` one that alerts.

## 10. Drop-ins and the list-reset trap
- `systemctl edit app` writes `/etc/systemd/system/app.service.d/override.conf`; `systemctl cat app` shows the merged result; `systemctl show -p ExecStart,Environment app` shows effective values.
- List settings append: to replace `ExecStart=` in a drop-in, first write an empty `ExecStart=` line, then the new one; otherwise the unit has two start commands and fails to load.
- After editing files by hand: `systemctl daemon-reload`, then `systemd-analyze verify app.service`.

## 11. Ad-hoc jobs and admin
- `systemd-run --unit=reindex -p MemoryMax=2G -p CPUWeight=20 --wait /opt/app/bin/reindex`: a one-off job with limits, logs in the journal, survives your SSH session.
- `systemd-run --on-active=5m ...` for timed rollbacks (main module rule 1).
- `run0` (systemd 256+) runs a command as root through the service manager instead of a setuid binary; keep `sudo` where policies and audit expect it.
- Socket activation (`app.socket` + `Accept=no`) holds the port during restarts so connections queue instead of failing: worth it for single-instance services that restart on deploy.

## 12. Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| `start` says OK, service dead | `Type=simple` hiding exec failure: `journalctl -u x -b` | Backgrounded `ExecStart` | Missing `User=`/directory |
| `Start request repeated too quickly` | Crash cause in journal | `RestartSec=` 100 ms default | Start limit window; `reset-failed` after the fix |
| Stop takes 90 s then SIGKILL | Daemon ignores SIGTERM | Children in another process group still running | `TimeoutStopSec=` vs real drain |
| Works by hand, fails as a unit | Sandbox denial (EPERM/SIGSYS) | Different env/PATH/working dir | Starts before network or mount |
| Secret visible in `systemctl show` | `Environment=` used | `SetCredential=` plaintext | Move to `LoadCredentialEncrypted=` |
| Service OOM-killed but "active" | `OOMPolicy=continue` | No `MemoryHigh` headroom | Leak: `systemd-cgtop` trend |
| Timer never fired after outage | `Persistent=` missing | Timer not enabled (`list-timers`) | Calendar spec in wrong zone |
| Old init script ignored after upgrade | systemd 260+ dropped SysV | No native unit shipped | Write one; `systemctl enable` |

## Sources
- systemd.service(5): https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html
- Credentials: https://systemd.io/CREDENTIALS/ ; systemd-creds(1): https://www.freedesktop.org/software/systemd/man/260/systemd-creds.html
- systemd 260 release summary: https://phoronix.com/news/systemd-260-released
- systemd 258 cgroup v1 removal: https://linuxiac.com/systemd-258-drops-cgroup-v1-raises-kernel-baseline-to-5-4/
