# Linux servers and networking

> Load when: running or hardening your own Linux machines and networks (VPS, home lab, on-prem): `sshd_config*`, `nftables.conf`, ufw, `*.service`/`*.timer`/`*.network`, `/etc/netplan/*.yaml`, `/etc/wireguard/*.conf`, zone files, ZFS/LVM/mdadm, restic/borg jobs, `upsmon.conf`, Proxmox, node_exporter; SSH, firewall, VLAN, NAT, DNS, WireGuard, Tailscale, UPS, power cut. Skip when: PaaS deploys, CI/CD, Dockerfiles (`../devops-cloud/MODULE.md`), Kubernetes (`../kubernetes-platform/MODULE.md`), socket code (`../networking-protocols/MODULE.md`). Pairs with: `../security/MODULE.md`, `../scripting-automation/MODULE.md`. Verified: 2026-12-21.

First-15-minutes baseline: `../devops-cloud/self-hosting.md`.

## Inspect first
1. What and where: `cat /etc/os-release; uname -r; systemctl --version`. Cloud sandbox: no route to the user's server: remote steps are `NOT_RUN(unavailable)`, handed over as commands plus expected output.
2. Access: console/IPMI or only SSH? A change that can cut SSH needs out-of-band access or auto-rollback (rule 1).
3. Network: `ip -br a; ip r; ip -6 r; resolvectl status`; public IPv4 or CGNAT (router WAN address in 100.64.0.0/10, or differs from `curl -4 ifconfig.me`); IPv6 present?
4. Listening surface: `ss -tulpn`; firewall in force: `nft list ruleset` (ufw and Docker both write here), `ufw status verbose`.
5. Services and timers: `systemctl --failed; systemctl list-timers; journalctl -p err -b`.
6. Storage: `lsblk -f; df -hT; zpool status -x; lvs; cat /proc/mdstat; smartctl -H /dev/<disk>`.
7. Backups: what runs, where it lands, last success, last restore test.
8. Power: UPS model and link, `upsc <ups>@localhost`, BIOS "restore on AC loss". In Algeria assume outages and brownouts; ask how long.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Server OS | Debian 13 "trixie" (13.8, 2026-11-21, systemd 257; verified 2026-12) | Ubuntu 26.04 LTS (kernel 7.0, OpenSSH 10.2, sudo-rs default) for vendor support, Livepatch. Debian 12: LTS-only to 2028-06-30 |
| SSH | Distro OpenSSH, ed25519 user keys, key-only, drop-in config; upstream is 10.6p2 (verified 2026-12) | Certificates (`TrustedUserCAKeys`) once there are more than a handful of hosts or people |
| SSH brute force | Key-only + built-in `PerSourcePenalties` (OpenSSH 9.8+) | fail2ban/CrowdSec for web and mail logs, or for SSH noise you still want blocked at the firewall |
| Firewall | Native nftables ruleset `/etc/nftables.conf`, `policy drop` on input/forward, `inet` family (IPv4+IPv6 in one table) | ufw on a single simple host; never mix hand rules with ufw on the same chains |
| Admin access | Tailscale (through CGNAT, ACLs, SSO) | Plain WireGuard to avoid a third party; Headscale for a self-hosted control plane |
| Reverse proxy | Caddy; versions in self-hosting.md | nginx for tuning, Traefik for Docker labels |
| Hypervisor (home lab) | Proxmox VE 9.3 (2026-11-25: Debian 13.8, kernel 7.0, ZFS 2.4; verified 2026-12) | Plain Debian + Incus/libvirt for one or two guests |
| Data storage | ZFS mirror (RAIDZ2 for 6+ disks), ECC RAM if possible | ext4 on LVM for root; mdadm RAID1 without ZFS |
| Backups | restic 0.19.1 (verified 2026-12) to an offsite S3-compatible or SFTP target | Borg 1.4.5 (verified 2026-12) over SSH with append-only; Borg 2 is still testing: not production |
| Metrics | node_exporter 1.13.1 + Prometheus 3.17.0 (2026-12-10; LTS 3.13.7) + Alertmanager 0.35.1 | Netdata for one box and zero setup; Uptime Kuma or a hosted pinger for outside-in checks |
| UPS | NUT 2.8.x (`upsd`, `upsmon`) | Vendor daemon only if NUT has no driver |

## Rules
1. Before touching sshd, firewall, network or bootloader remotely, keep a second root session and arm an automatic rollback: one typo locks you out.
2. Run commands on the user's real servers only with an explicit yes; never claim a remote change worked without its verification output.
3. Configure through drop-ins (`sshd_config.d/`, `systemctl edit`, `journald.conf.d/`), so upgrades never overwrite your edits.
4. Default-deny inbound for IPv4 and IPv6 alike and prove it from outside, because an AAAA record with no IPv6 firewall is an open door.
5. Admin planes (SSH, Proxmox :8006, IPMI/iDRAC, router UIs, databases, Docker API, `upsd`) listen on LAN/VPN only, because scanners hit them first.
6. Every daemon is a systemd unit with its own user, `Restart=on-failure` and sandboxing, so a crash or compromise stays contained (`systemd-analyze security <unit>`).
7. Timers use `Persistent=true`, so a run missed during a power cut happens at boot.
8. journald `Storage=persistent` plus `SystemMaxUse=`, because after a crash or outage you need the old logs, and a full disk is the next outage.
9. RAID, mirrors and snapshots are availability, not backup: one bad delete, ransomware or a controller fault takes every copy. Backups go offsite, encrypted, and the server cannot delete them (append-only, object lock, or pulled by the backup host).
10. A backup is proven only by a scheduled restore drill into a scratch location; record date and result.
11. Wire power loss before it happens: `upsmon` shuts down cleanly at low battery, BIOS powers on when AC returns, mounts and services start in order (`x-systemd.automount` for NAS shares).
12. Lower a DNS TTL one old-TTL before a change and check the authoritative server (`dig @ns1...`), because resolvers cache.
13. Security updates install automatically, but kernel/libc fixes need a reboot: schedule it; `needrestart` lists stale processes.
14. For "access it from outside", offer VPN or an outbound tunnel first; port-forward only public services, behind a TLS proxy.

**Expert moves.**
- Read effective config, never the file: `sshd -T`, `nft list ruleset`, `systemctl cat`, `resolvectl status`.
- Scan from outside on IPv4 and every global IPv6: `ss -tulpn` shows intent, `nmap` shows truth.
- `Type=exec` + `RestartSec=5s` + `RestartSteps` + `OnFailure=` alert: default 100 ms restarts hit the 5-in-10 s start limit and stay dead.
- Secrets through `LoadCredentialEncrypted=` (TPM2/host-bound), never `Environment=`.
- Fix MTU before tuning buffers: WireGuard over PPPoE/4G at 1412 or lower.
- Before a distro upgrade crossing systemd 260, replace every `/etc/init.d` script with a native unit.

## Patterns
**Safe remote change with automatic rollback** (firewall shown; same idea for sshd/network):
```bash
sudo cp /etc/nftables.conf /root/nftables.conf.bak
sudo systemd-run --on-active=5m --unit=fw-rollback /usr/sbin/nft -f /root/nftables.conf.bak
sudo nft -c -f /etc/nftables.conf && sudo nft -f /etc/nftables.conf   # -c = check only
# open a NEW ssh session; if it works:
sudo systemctl stop fw-rollback.timer
```
Netplan has this built in: `sudo netplan try` reverts after 120 s unless confirmed.

**Minimal nftables host firewall** (`/etc/nftables.conf`, enabled by `nftables.service`):
```
flush ruleset
table inet filter {
  chain input {
    type filter hook input priority filter; policy drop;
    ct state established,related accept
    ct state invalid drop
    iif lo accept
    meta l4proto { icmp, ipv6-icmp } accept   # IPv6 breaks without ICMPv6 (ND, PMTU)
    tcp dport { 80, 443 } accept
    iifname { "wg0", "tailscale0" } tcp dport 22 accept
    udp dport 51820 accept                     # WireGuard
  }
  chain forward { type filter hook forward priority filter; policy drop; }
}
```
Docker publishes ports through its own chains and bypasses this: see `../devops-cloud/self-hosting.md`.

**sshd drop-in** (`sshd_config.d/10-local.conf`: first value read wins, so it beats a VPS image's `50-cloud-init.conf` with `PasswordAuthentication yes`):
```
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
AllowGroups sshusers
ListenAddress 100.64.0.10   # the VPN address only, where possible
```
Check the effective config, not the file: `sudo sshd -t && sudo sshd -T | grep -Ei 'passwordauth|permitroot|allowgroups'`.

**Hardened service unit**: `Type=exec`, `DynamicUser=yes` + `StateDirectory=`, `ProtectSystem=strict`, `NoNewPrivileges=yes`, `PrivateTmp=yes`, secrets via `LoadCredentialEncrypted=`; full template, breakage map and restart backoff in `systemd-service-engineering.md`. Validate: `systemd-analyze verify x.service`, `systemd-analyze security x.service`.

**WireGuard MTU**: WireGuard adds 60 bytes (IPv4) or 80 (IPv6); `wg-quick` defaults to 1420, which assumes a 1500 path. On PPPoE/DSL (1492) or 4G use 1412 or lower; peers behind NAT/CGNAT need `PersistentKeepalive = 25`. Full config: `network-diagnosis.md`.

**Cloud vs owned**: 36-month cost (hardware, UPS, spares, measured watts x tariff, link, your time) vs instance + storage + egress + backup; worksheet in `home-lab.md`.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Locked out after an sshd change, or passwords still accepted | Syntax error/`AllowGroups` typo; `50-cloud-init.conf` read before yours (first value wins) | Console/rescue; `sshd -t`, `sshd -T`; lower-numbered drop-in; rule 1 |
| ACME renewal fails only for some clients/after adding IPv6 | AAAA points to the box but nothing listens or the firewall drops on IPv6 | Serve and allow IPv6, or remove the AAAA |
| WireGuard handshakes fine, SSH/HTTPS stall on large transfers | MTU too high for PPPoE/4G/CGNAT path | MTU 1412 or lower, or MSS clamping on the router |
| Tailscale slow, `tailscale status` shows `relay` | No direct UDP path (double NAT/CGNAT), traffic via DERP | `tailscale netcheck`; allow UDP out; forward UDP 41641 if you have a public IP |
| Nightly job skipped after a power cut | Timer without `Persistent=true` | `Persistent=true`; alert on missing runs (dead-man ping) |
| Disk full, services crash | Journal, Docker json logs, old kernels, ZFS snapshots | Cap journald, Docker log rotation, `apt autoremove`, snapshot retention; alert at 80% |
| ZFS pool DEGRADED for weeks unnoticed | No ZED alerts, no health check | ZED notifications, monthly scrub, metrics alert |
| Service "active" but dead, or `Start request repeated too quickly` | `Type=simple` hides exec failure; 100 ms restarts hit the start limit | `Type=exec`, `RestartSec`/`RestartSteps`, `reset-failed` after the fix |
| Netplan or networkd change drops the box | Wrong interface name (`enp3s0` vs `eth0`), gateway on a removed route | `netplan try`; match by MAC; console access |
| TLS errors and failed apt after a long outage | Clock wrong (dead RTC battery, no NTP before services start) | NTP sync at boot, `timedatectl`, replace CMOS battery |
| restic script reports failure after upgrade | restic 0.19: exit 3 for a missing source path or a failed `forget` (was 0), 130 on Ctrl-C, invalid `RESTIC_*` env values now fatal | Fix the path/env; treat 3 as "incomplete", alert on it |
| SSH certificate logins fail after OpenSSH 10.3+ | certs with empty principals no longer match any principal | reissue certs with explicit principals (`ssh-keygen -n`) |
| Ubuntu 26.04: a sudoers trick stops working | sudo-rs (default) lacks some sudo features | Simplify the rule; original sudo stays installable |

## Security
General threats: `../security/MODULE.md`. Host and network specifics:
- SSH: passphrase or hardware keys (`ed25519-sk`), one per person and device, removed on departure; `ProxyJump`, never agent forwarding to shared hosts.
- BMC/IPMI, Proxmox, router and UPS cards run old firmware: management VLAN, no internet route.
- Segment: LAN, servers, IoT/cameras, guests on VLANs with forward `drop`; cameras reach neither internet nor servers.
- Backup encryption key kept off the server too; backup credentials append-only.
- Packages only from distro or signed vendor repos (`signed-by=`); no unread `curl | sudo bash`.
- Alert on new `authorized_keys` entries and new listening ports.

## Performance
Measure first: `iperf3 -c host -P 4` (and `-R`), `mtr -rwz host`, `fio` (4k random and 1M sequential, direct I/O), `iostat -xz 1`, node_exporter history.
- Network: BBR (`net.core.default_qdisc=fq`, `net.ipv4.tcp_congestion_control=bbr`) helps long or lossy paths such as Algeria-EU; fix MTU before tuning buffers.
- ZFS: `recordsize` per dataset (16K-64K DB/VM disks, 1M media/backups), `compression=lz4|zstd`, `atime=off`; cap ARC on VM hosts; never on hardware RAID or SMR.
- VMs: virtio, `cpu: host`; LXC for Linux services that need no own kernel.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Config syntax | `sshd -t`, `nft -c -f <file>`, `caddy validate`, `nginx -t`, `systemd-analyze verify <unit>`, `systemd-analyze calendar '<spec>'` | PASS/FAIL |
| Effective SSH policy | `sshd -T` shows `passwordauthentication no`, `permitrootlogin no` | PASS/FAIL |
| Exposure | `ss -tulpn` + outside `nmap -Pn <ipv4>` and `nmap -6 <ipv6>` list only intended ports | PASS/FAIL |
| HTTP service | `node "${CLAUDE_SKILL_DIR}/kit/smoke.mjs" . --base https://host` ; `curl -vI` shows valid chain | PASS/FAIL |
| Storage health | `zpool status -x` = "all pools are healthy"; `smartctl -H`; last scrub date | PASS/FAIL |
| Backup | `restic check --read-data-subset=5%` and a restore into `/tmp/restore-test` with file/row comparison | PASS/FAIL; no drill = FAIL |
| Power path | `upsc ups@localhost ups.status` = `OL`; a test shutdown (`upsmon -c fsd` in a window) or pulled plug with the owner present | PASS/FAIL or NOT_RUN |
| Scripts | `shellcheck`; `node "${CLAUDE_SKILL_DIR}/kit/gate.mjs" .` | PASS/FAIL |
| Remote steps from the sandbox | no route, no keys | NOT_RUN(unavailable): give commands + expected output |

## Review checklist
- [ ] Remote-risky changes have a rollback; edits are drop-ins; effective config checked.
- [ ] Inbound default-deny covers IPv6; ICMPv6 allowed; admin ports on VPN/LAN only.
- [ ] Units: `Type=exec`, own user, sandboxing, restart backoff; timers `Persistent=true`; no SysV scripts.
- [ ] journald persistent and capped; disk alerts at 80%.
- [ ] Backups offsite, encrypted, append-only/pull, restore drill dated.
- [ ] UPS shutdown and BIOS power-on tested; DNS TTL lowered before moves.
- [ ] No `curl | bash`; secrets via credentials, not unit files.
- [ ] "Done on the server" claims come with command output, else NOT_RUN.

## Go deeper
- `hardening-checklist.md`: hardening or auditing a server: ordered checklist (sudo, SSH, nftables, updates, systemd sandboxing, journald, CrowdSec/fail2ban) with commands.
- `home-lab.md`: home servers: Proxmox/LXC, ZFS/LVM/RAID, VLANs, UPS/NUT for power cuts, CGNAT and flaky links, restic jobs, cost worksheet.
- `network-diagnosis.md`: "cannot connect", DNS, NAT, MTU, IPv6, WireGuard, latency: layered method with ip/ss/dig/mtr/tcpdump/nft trace.
- `triage-and-limits.md`: open for a slow, hung or OOM-killing box, fd/conntrack/backlog limits, symptom -> checks, nginx proxy traps (add_header, alias, 1.29.7+ keep-alive), sysctls.
- `systemd-service-engineering.md`: open for unit `Type=`, ordering vs requirement, restart backoff and start limits, clean stop, credentials, sandbox breakage map, resource control, timers, drop-in traps, SysV removal (260).
- Siblings: `../devops-cloud/self-hosting.md`; packet captures and TLS on the wire: `../networking-protocols/MODULE.md`.

## Sources
- Debian releases (13.8, 2026-11-21; Debian 12 LTS to 2028-06-30): https://www.debian.org/releases/
- Ubuntu 26.04 LTS security changes (sudo-rs, OpenSSH 10.2, kernel 7.0): https://ubuntu.com/blog/ubuntu-26-04-lts-security-updates
- OpenSSH release notes (9.8 PerSourcePenalties on by default, 10.0 DSA removed and mlkem768x25519 default, 10.6p2): https://www.openssh.org/releasenotes.html
- Proxmox VE 9.3 release: https://forum.proxmox.com/threads/proxmox-virtual-environment-9-3-released.187799/
- restic releases (0.19.0 exit-code changes, 0.19.1): https://github.com/restic/restic/releases ; Borg release series: https://borgbackup.org/releases
- Prometheus downloads (node_exporter 1.13.1, Prometheus 3.17.0): https://prometheus.io/download/
- Network UPS Tools: https://networkupstools.org/
