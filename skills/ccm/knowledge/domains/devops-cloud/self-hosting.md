# Self-hosting: VPS, home server, Raspberry Pi

> Read when: the app runs on a machine you administer (VPS, dedicated, home lab, Pi), not a PaaS. Commands assume Debian 13 or Ubuntu 26.04 LTS (released 2026-04); check `cat /etc/os-release` first. Every command that changes a remote server is the owner's call: prepare it, show it, run it only with an explicit yes. Verified: 2026-12-18.

## 1. Decide first
| Situation | Choice |
|---|---|
| One app + Postgres, low traffic | one VPS, Docker Compose, Caddy in front |
| Several apps on one box | Compose per app, one shared reverse proxy (Caddy or Traefik) on a shared Docker network |
| Home server behind CGNAT or without a static IP | outbound tunnel (Cloudflare Tunnel, Tailscale Funnel) instead of port forwarding |
| Admin access only for you | Tailscale/WireGuard; SSH not exposed publicly at all |
| Needs HA or zero-downtime across machines | reconsider a PaaS or managed DB before building a cluster |

Algeria note: home lines often lack a public static IPv4, so tunnels beat port forwarding; choose a VPS provider you can actually pay with your card, and prefer an EU region for latency. Measure with `ping`/`mtr` before buying.

## 2. Base hardening (first 15 minutes on a new server)
1. Update: `apt update && apt full-upgrade`, reboot if a kernel landed.
2. Create a sudo user; install your SSH public key in `~/.ssh/authorized_keys` (ed25519).
3. In a drop-in file `/etc/ssh/sshd_config.d/10-hardening.conf`:
```
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
AllowUsers deploy
```
   Then `sshd -t` (syntax check) and reload; keep the current session open and test a new login before closing it, or you lock yourself out.
4. Automatic security updates: `apt install unattended-upgrades` and enable it (`dpkg-reconfigure -plow unattended-upgrades`).
5. Firewall: default deny inbound, allow 22 (or only from your VPN), 80, 443. With UFW: `ufw default deny incoming`, `ufw allow OpenSSH`, `ufw allow 80,443/tcp`, `ufw enable`.
6. Time sync on (`timedatectl`), hostname set, swap file on small VPS to avoid OOM kills during builds.
7. Optional: fail2ban or CrowdSec for SSH and proxy logs; not a substitute for key-only SSH.

**Docker bypasses UFW.** Published ports (`ports: "5432:5432"`) are inserted into iptables/nftables ahead of UFW rules, so the database is world-reachable even with `ufw deny`. Fixes: publish only the proxy (80/443); bind internal services to loopback (`"127.0.0.1:5432:5432"`) or do not publish them at all and use the Compose network; filter in the `DOCKER-USER` chain if you must. Docker 29 adds an experimental nftables backend (`--firewall-backend=nftables`); setups using `DOCKER-USER` need migration before switching.

## 3. Docker Compose in production
```yaml
services:
  app:
    image: ghcr.io/acme/app@sha256:<digest>
    restart: unless-stopped
    env_file: .env            # chmod 600, not in git
    depends_on: { db: { condition: service_healthy } }
    healthcheck: { test: ["CMD", "node", "healthcheck.js"], interval: 30s, retries: 3 }
    logging: { driver: json-file, options: { max-size: "10m", max-file: "3" } }
    deploy: { resources: { limits: { memory: 512m } } }
  db:
    image: postgres:<major>
    volumes: [ "pgdata:/var/lib/postgresql/data" ]
    healthcheck: { test: ["CMD-SHELL", "pg_isready -U app"], interval: 10s }
volumes: { pgdata: {} }
```
Rules:
- Pin images by digest (or exact tag) and update deliberately; `latest` changes under you on the next pull.
- No published port for the database; the app reaches it as `db:5432` on the Compose network.
- Log rotation is mandatory; default json-file logs grow until the disk is full.
- Deploy: `docker compose pull && docker compose up -d --wait` (waits for healthchecks), then smoke test; keep the previous digest written down for rollback.
- Secrets: `.env` with mode 600 owned by the deploy user, or Compose `secrets:` files; never baked into images.
- Prune old images on a schedule (`docker image prune -a --filter until=168h`) after confirming the rollback image is kept.
- Run the app container as non-root (see the Dockerfile pattern in `MODULE.md`).

## 4. Reverse proxy and TLS
| Proxy | Pick when | Notes |
|---|---|---|
| Caddy 2.11.x | default: automatic HTTPS with almost no config | Caddyfile per site; obtains and renews certificates itself |
| Traefik 3.7.x | many containers, routing by Docker labels | needs the Docker socket: mount read-only or use a socket proxy, since socket access is root-equivalent |
| nginx 1.30.x stable | existing nginx expertise, fine-grained tuning | pair with certbot or acme.sh; patch fast: 1.30.7 (2026-11-18), 1.30.8 (11-23) and 1.30.9 (12-09) were all security releases, 17 CVEs in three weeks |

Minimal Caddyfile:
```
app.example.com {
  encode zstd gzip
  reverse_proxy app:3000
}
```
- DNS A/AAAA records must point at the server before the first start, and ports 80/443 must be reachable, or the ACME challenge fails (behind a tunnel, use the tunnel's TLS or a DNS challenge).
- Certificate lifetimes are shrinking (Let's Encrypt default profile: 64 days from 2027-02-10, 45 days from 2028-02-16). Use an ACME client with ARI (renewal information) or renew at about two thirds of the lifetime; any cron that renews every 60 days will break. Monitor expiry.
- Forward the real client IP correctly and make the app trust only the proxy (`trust proxy` set to the hop count, not `true`), or rate limits and logs see the proxy's IP.
- Security headers (HSTS, CSP, nosniff, frame-ancestors) at the app or proxy, once, not both with conflicting values.

## 5. Backups: 3-2-1, and proven
3 copies, 2 different media/providers, 1 offsite (and ideally 1 immutable or offline).
- Databases: logical dumps (`pg_dump -Fc`, `mysqldump --single-transaction`) or the DB's own physical backup tool; never copy a live data directory as a backup.
- Files and dumps: restic or BorgBackup to object storage (S3-compatible) with encryption; keep the repository password outside the server too.
- Schedule with systemd timers or cron; alert when a backup did not run (dead-man's switch, e.g. a healthcheck ping service).
- Retention example to adapt: daily x 7, weekly x 4, monthly x 6.
- Restore drill: monthly, restore the latest dump into a fresh container, run row counts or the app's smoke test against it. A backup never restored does not count (`../../checks.md` L5).
- Snapshot features of the VPS provider are a convenience, not the offsite copy.

## 6. Networking basics that cause most outages
- Private ranges (10/8, 172.16/12, 192.168/16, 100.64/10 CGNAT) are not reachable from the internet; a service bound to `127.0.0.1` is reachable only from the same host or container.
- Inside a container, `localhost` is the container itself; reach siblings by service name.
- DNS changes propagate per TTL: lower the TTL a day before a migration.
- IPv6: if you publish an AAAA record, the service and firewall must work on IPv6 too, or some clients fail.
- MTU issues inside tunnels/VPNs show up as hanging TLS handshakes or large requests failing; lower the MTU on the tunnel interface.
- Check listening sockets with `ss -tlnp`; test from outside with `curl -v https://host` from another machine.

## 7. Operate
- Monitoring: an external uptime check on the health URL (Uptime Kuma self-hosted, or a hosted checker); disk, memory and certificate-expiry alerts. A full disk is the most common self-hosting outage.
- Logs: `docker compose logs --since 1h app`; ship to a central store only when there is more than one box.
- Updates: OS patches automatic; images rebuilt and redeployed at least monthly and on base-image CVEs.
- Access: SSH keys per person, removed when they leave; no shared root password.
- Raspberry Pi/home lab: use an SSD (SD cards wear out under databases), a UPS or at least a filesystem that survives power cuts, and ARM64 images (`docker manifest inspect` to confirm the arch exists).
- Never expose deliberately vulnerable lab apps (`../security/authorized-testing.md`) on a public address.

## 8. Verify
| Check | How | Verdict |
|---|---|---|
| SSH hardened | `sshd -T | grep -E 'permitrootlogin|passwordauthentication'` shows `no` | PASS/FAIL |
| Open ports | `ss -tlnp` on the box plus an outside scan of your own IP (`nmap -Pn <your-ip>`) shows only 22/80/443 or less | PASS/FAIL |
| TLS | `curl -vI https://app.example.com` (valid chain, HSTS); expiry date visible | PASS/FAIL |
| App healthy | `docker compose ps` all healthy; `node "${CLAUDE_SKILL_DIR}/kit/smoke.mjs" . --base https://app.example.com` | PASS/FAIL |
| Backup | restore drill result with row counts | PASS/FAIL; not done = FAIL for L5 |
| From the cloud sandbox | no SSH key or network route to the server | NOT_RUN(unavailable): hand the owner the exact commands and expected output |

## Sources
- Docker Engine v29 notes (nftables backend, DOCKER-USER), https://www.docker.com/blog/docker-engine-version-29/
- Let's Encrypt, From 90 to 45 days, https://letsencrypt.org/2025/12/02/from-90-to-45.html
- nginx 2026 releases, https://nginx.org/2026.html ; Traefik releases, https://www.github.com/traefik/traefik/releases
- Ubuntu 26.04 LTS release notes, https://documentation.ubuntu.com/release-notes/26.04/
- Caddy documentation, https://caddyserver.com/docs/ ; Debian releases (13 "trixie", 2025-08-09), https://www.debian.org/releases/
