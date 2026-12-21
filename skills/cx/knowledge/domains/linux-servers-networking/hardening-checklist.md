# Server hardening checklist (Debian 13 / Ubuntu 26.04)

> Read when: hardening a new server, auditing an existing one, or reviewing a hardening script/Ansible role. Each step: what, the command, how to prove it. Run on the owner's box only with their yes; keep a second session open (MODULE.md rule 1). Verified: 2026-12-18.

## 0. Baseline facts to record
- `cat /etc/os-release`, `uname -r`, `systemd --version | head -1`, `ssh -V`, `nft --version`.
- Ubuntu 26.04 ships sudo-rs as `sudo` (original sudo still installable as a fallback), rust-coreutils, OpenSSH 10.2, kernel 7.0 baseline, TPM-backed full-disk encryption GA. Debian 13 ships classic sudo and GNU coreutils. Scripts that parse `sudo -l` output or rely on rare sudoers features: test on the target.
- Inventory: `ss -tulpn`, `systemctl list-unit-files --state=enabled`, `getent passwd | awk -F: '$3>=1000'`, `ls /etc/sudoers.d`, `crontab -l` for each user, `systemctl list-timers`.

## 1. Accounts and privilege
1. One named admin user per person; no shared accounts. Group `sudo` (Debian/Ubuntu) membership is the admin list: `getent group sudo`.
2. Lock root password login: `passwd -l root` (console access via sudo user or rescue mode).
3. Sudoers rules in `/etc/sudoers.d/<name>` edited with `visudo -f`, mode 0440. Narrow automation rules to exact commands with absolute paths; no wildcards in arguments (`/usr/bin/systemctl restart app` not `systemctl *`).
4. Service accounts: `useradd --system --no-create-home --shell /usr/sbin/nologin svc`.
5. Prove: `sudo -l -U <user>`; `awk -F: '$2 !~ /^[!*]/' /etc/shadow` lists only accounts that should have passwords.

## 2. SSH
1. Keys: `ssh-keygen -t ed25519 -a 100` (or `-t ed25519-sk` with a FIDO key). DSA is gone since OpenSSH 10.0; RSA keys under 3072 bits should be replaced.
2. Drop-in `/etc/ssh/sshd_config.d/10-local.conf` (see MODULE.md pattern). Add as needed: `AllowGroups sshusers`, `MaxAuthTries 3`, `LoginGraceTime 20`, `X11Forwarding no`, `AllowAgentForwarding no`, `AllowTcpForwarding no` (unless used for tunnels).
3. Brute force: `PerSourcePenalties` is on by default since OpenSSH 9.8 (10.3 added an `invaliduser` penalty). Key-only auth plus this makes fail2ban for SSH optional.
4. Post-quantum key exchange `mlkem768x25519-sha256` is the default since 10.0; clients since 10.1 warn (`WarnWeakCrypto`) when a server negotiates a non-PQ exchange: upgrade the old server rather than silencing the warning.
5. Many hosts: an SSH CA (`ssh-keygen -s ca -I id -n user -V +52w key.pub`) and `TrustedUserCAKeys` instead of copying `authorized_keys` everywhere; short validity makes removal automatic.
6. OpenSSH 10.1-10.6 changes that break automation (release notes, verified 2026-12-21): agent sockets moved from `/tmp` to `~/.ssh/agent` (10.1: scripts globbing `/tmp/ssh-*` find nothing); certificates with empty principals match nobody (10.3); seccomp/NO_NEW_PRIVS failures are fatal on Linux (10.4); sshd now logs clients without post-quantum key agreement (`WarnWeakCrypto`), new private keys use 32 KDF rounds (slower unlock), the client refuses command-line usernames containing `$` or `\`, and `scp -R` warns before removal (10.6). 10.6p2 (2026-11-05) fixes a password-auth bypass on musl builds without PAM: patch Alpine-style hosts first.
7. Prove: `sshd -T | grep -Ei 'passwordauth|kbdinteractive|permitroot|allowgroups|persourcepenalties'`; from outside `ssh -o PreferredAuthentications=password -o PubkeyAuthentication=no user@host` must be refused.

## 3. Firewall
1. Choose one manager: native nftables (`/etc/nftables.conf` + `systemctl enable --now nftables`) or ufw. Docker and libvirt add their own tables; read `nft list ruleset` to see the real state.
2. Input policy `drop`, `ct state established,related accept`, loopback accept, ICMP and ICMPv6 accept (IPv6 neighbour discovery and path MTU need it), then explicit service ports.
3. Admin ports only on the VPN interface (`iifname "wg0"`/`"tailscale0"`) or from a management subnet (`ip saddr 192.168.10.0/24`).
4. Rate-limit noisy public ports if needed: `tcp dport 22 ct state new limit rate over 10/minute drop`.
5. Logging dropped packets for diagnosis only, rate-limited: `limit rate 5/minute log prefix "nft-drop " drop`.
6. ufw users: `/etc/default/ufw` `IPV6=yes`; `ufw status numbered`.
7. Prove: `nmap -Pn -p- <ipv4>` and `nmap -6 -Pn -p- <ipv6>` from an outside machine; only intended ports open.

## 4. Updates
1. `apt install unattended-upgrades needrestart apt-listchanges`; `dpkg-reconfigure -plow unattended-upgrades`.
2. Origins: security only by default; add `-updates` deliberately. Third-party repos (Docker, PostgreSQL PGDG) need their own origin lines to be auto-updated.
3. Reboots: `Unattended-Upgrade::Automatic-Reboot "true"` with `Automatic-Reboot-Time "04:00"` only for boxes that tolerate it (stateless, behind HA). Otherwise alert on `/var/run/reboot-required`.
4. Ubuntu Pro Livepatch is an option for kernel fixes without reboot on Ubuntu LTS.
5. Prove: `systemctl status unattended-upgrades`, `/var/log/unattended-upgrades/unattended-upgrades.log` has recent runs; `apt list --upgradable` mostly empty.

## 5. systemd sandboxing for your services
Start from this and loosen only what breaks (read the journal after each change):
```ini
[Service]
User=app
NoNewPrivileges=yes
ProtectSystem=strict
ReadWritePaths=/var/lib/app
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
RestrictNamespaces=yes
LockPersonality=yes
MemoryDenyWriteExecute=yes   # breaks JITs (Node, Java, LuaJIT): drop it there
SystemCallFilter=@system-service
CapabilityBoundingSet=
AmbientCapabilities=         # add CAP_NET_BIND_SERVICE only to bind <1024
```
- Secrets: `LoadCredential=<name>:<root-only file path>` (the service reads it from `$CREDENTIALS_DIRECTORY/<name>`) instead of `Environment=` lines, which `systemctl show` prints.
- `DynamicUser=yes` for stateless helpers; `StateDirectory=app` creates `/var/lib/app` with the right owner.
- Prove: `systemd-analyze security app.service` exposure score drops (aim below 5, "OK" or better), service still passes its smoke test.

## 6. Logging and audit
1. Journald drop-in `/etc/systemd/journald.conf.d/10-local.conf`: `Storage=persistent`, `SystemMaxUse=1G`, `MaxRetentionSec=3month`. `systemctl restart systemd-journald`.
2. Useful queries: `journalctl -u ssh -S today`, `journalctl _COMM=sudo -S -7d`, `journalctl -k -p warning -b -1` (previous boot, after a crash or power cut).
3. auditd for regulated or multi-admin boxes: watch `/etc/sudoers*`, `/etc/ssh/`, `/root/.ssh/`, `authorized_keys`.
4. Ship logs off-box when there is more than one server (Loki/Vector/rsyslog TLS); an attacker with root edits local logs.

## 7. Intrusion response helpers
- CrowdSec: parses logs, shares community blocklists, enforces through a bouncer (nftables bouncer). Good for public web/mail servers. fail2ban: simpler, local only, regex jails; enable only jails for services you run.
- File integrity: `debsums -c` (package files changed), AIDE for full baselines. Re-baseline after planned changes, or every alert becomes noise.
- Rootkit scanners give false positives; trust package verification and off-box logs more.

## 8. Kernel and network sysctls (`/etc/sysctl.d/90-local.conf`)
```
net.ipv4.conf.all.rp_filter = 1          # 2 (loose) on multi-homed/VPN routers
net.ipv4.conf.all.accept_redirects = 0
net.ipv6.conf.all.accept_redirects = 0
net.ipv4.conf.all.send_redirects = 0
net.ipv4.tcp_syncookies = 1
kernel.kptr_restrict = 2
kernel.dmesg_restrict = 1
fs.protected_symlinks = 1
fs.protected_hardlinks = 1
```
Routers/VPN gateways also need `net.ipv4.ip_forward = 1` (and `net.ipv6.conf.all.forwarding = 1`, which disables router-advertisement autoconfig on that host unless `accept_ra = 2`). Apply with `sysctl --system`.

## 9. Disk, boot and physical
- Full-disk encryption (LUKS) for machines that leave your control (laptops, colo); unattended reboot then needs TPM unlock (Ubuntu 26.04 GA) or a network unlock (dropbear-initramfs / Tang+Clevis).
- Separate `/var/lib/<db>` or data datasets so a full log disk cannot stop the database.
- BIOS/UEFI password, boot order locked, Secure Boot on where the drivers allow (NVIDIA DKMS modules need MOK enrolment).

## 10. Audit tools
- `lynis audit system`: broad list of findings; treat as hints, not a score to chase.
- `systemd-analyze security` (all units), `ss -tulpn`, `nft list ruleset`, `sshd -T`.
- Record results and the date in the repo's ops notes; re-run after every major upgrade (e.g. Debian 12 -> 13).

## Sources
- OpenSSH release notes: https://www.openssh.org/releasenotes.html
- Ubuntu 26.04 LTS security changes: https://ubuntu.com/blog/ubuntu-26-04-lts-security-updates
- systemd.exec manual (sandboxing options): https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html
