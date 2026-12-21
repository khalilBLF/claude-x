# Home lab and owned servers

> Read when: designing or fixing a home server, rack or small on-prem setup: Proxmox/LXC layout, disks (ZFS, LVM, RAID), VLANs, UPS and power cuts, unreliable internet, CGNAT, backup jobs, deciding cloud vs owned hardware. Verified: 2026-12-18.

## 1. Layout that survives mistakes
| Layer | Default | Why |
|---|---|---|
| Hypervisor | Proxmox VE 9.3 (Debian 13.8, kernel 7.0 default, 7.3 opt-in, ZFS 2.4, QEMU 11.1, LXC 7.0) | Web UI, ZFS built in, snapshots, backups to Proxmox Backup Server |
| Linux services | Unprivileged LXC containers | Near-native speed, small RAM; one service per container |
| Docker stacks | One VM (or unprivileged LXC with nesting) running Compose | Docker inside LXC works but complicates AppArmor/ZFS; a VM is simpler to reason about |
| Other OS, appliances, GPU passthrough | VM | Own kernel, PCIe passthrough (IOMMU on in BIOS, `intel_iommu=on`/AMD default) |
| Router/firewall | Dedicated small box or VM with two NICs (OPNsense/OpenWrt/pfSense) | Keep internet working when the lab is down for maintenance; a router VM dies with its host |

Rules:
- Keep the hypervisor plain: no extra services on the Proxmox host itself; everything in guests.
- Give each guest a static DHCP lease or static IP, and a DNS name (local DNS on the router, `.home.arpa` is the reserved suffix for home networks).
- Snapshot before every upgrade inside a guest; delete old snapshots (they hold space and slow ZFS).

## 2. Disks
| Need | Choice | Notes |
|---|---|---|
| Root/OS | Mirror of two small SSDs (ZFS RAID1 in the Proxmox installer) or ext4 on LVM | Enterprise SSDs with power-loss protection last far longer under ZFS/VM write load |
| VM/LXC disks | ZFS mirror on NVMe/SSD | `recordsize`/`volblocksize` 16K-64K; `compression=lz4` |
| Bulk data/media | ZFS RAIDZ2 (6+ disks) or mirrors | RAIDZ1 on large disks risks a second failure during the long resilver |
| Backups target | Separate machine or USB disk rotated offsite, plus cloud | Same pool = not a backup |

- RAID is not backup: it protects against one disk dying, not deletion, corruption written by software, ransomware, theft, fire, or a power surge killing every disk at once.
- ZFS needs disks it can see directly: HBA in IT mode, not hardware RAID; avoid SMR disks (resilvers can take days and fail).
- Scrub monthly (`zpool scrub`, Proxmox schedules it) and alert on `zpool status -x`; SMART long tests monthly (`smartd`).
- ZFS copy-on-write keeps the pool consistent after a power cut, but only if disks honour cache flushes: avoid cheap USB bridges for pools.
- mdadm + LVM is fine for a simple Debian box: `mdadm --detail /dev/md0`, `mdmonitor` mail configured, or nobody hears about the dead disk.

## 3. Network segmentation
| VLAN | Members | May reach |
|---|---|---|
| 10 mgmt | Proxmox UI, BMC/IPMI, switch, UPS card | nothing; reached only from admin devices/VPN |
| 20 servers | guests | internet (updates), DNS |
| 30 LAN | your PCs and phones | servers (needed ports), internet |
| 40 IoT/cameras | ESP32 devices, cameras, TVs | MQTT broker/NVR only; cameras no internet |
| 50 guests | visitors | internet only |

- Proxmox: make the bridge VLAN-aware (`bridge-vlan-aware yes` on `vmbr0`) and set the VLAN tag per guest NIC; the switch port to the host is a trunk.
- The router enforces inter-VLAN policy; default drop between VLANs, explicit allows.
- mDNS/AirPlay/Chromecast across VLANs needs an mDNS reflector; add it deliberately, not by flattening the network.
- IPv6: if the ISP gives a prefix by DHCPv6-PD, each VLAN gets its own /64; the firewall must drop unsolicited inbound IPv6 just like IPv4 (no NAT to hide behind).

## 4. Power cuts and brownouts (Algeria and anywhere unreliable)
Plan for frequent short cuts, occasional long ones, and voltage swings, especially at summer peak.

**UPS choice**
- Size: sum the measured wall watts of server, switch, router, modem/ONT; choose a UPS whose watt rating (not VA) is at least 1.5x that, and check the runtime chart at your load. Line-interactive with AVR handles sags and swells; online double-conversion for very dirty power or a generator source.
- Servers with active-PFC power supplies want a pure sine wave output; "simulated sine" units can make them drop out on battery.
- Put the modem/ONT and router on the UPS (or a small DC UPS), otherwise the network dies first and remote shutdown messages never arrive.
- Lead-acid batteries age fast in heat: keep the UPS cool, test runtime twice a year, budget a battery replacement every few years.

**Clean shutdown with NUT** (Network UPS Tools 2.8.x)
```
# /etc/nut/nut.conf
MODE=standalone            # netserver if other hosts listen to this UPS
# /etc/nut/ups.conf
[ups]
  driver = usbhid-ups      # nut-scanner -U finds the right driver
  port = auto
# /etc/nut/upsmon.conf  (credentials defined in upsd.users, file mode 640)
MONITOR ups@localhost 1 upsmon <secret-from-upsd.users> primary
SHUTDOWNCMD "/sbin/shutdown -h +0"
```
- `primary` (older docs: `master`) is the host that shuts down last and tells the UPS to cut power; other hosts run `upsmon` as `secondary` over the network (`MODE=netclient`), listening only on the management VLAN.
- Default trigger is low battery (`LB`); to shut down after N minutes on battery instead, use `upssched` with a timer on `ONBATT`.
- Proxmox: guests shut down cleanly when the host shuts down (set per-guest start/shutdown order and timeouts so the database guest has time).
- Test: `upsc ups@localhost` shows `ups.status: OL`; then pull the UPS plug with the owner present and watch the sequence. A shutdown path never tested fails on the day.

**Coming back**
- BIOS: "Restore on AC power loss" = Power On (or Last State). Without it the box stays off after the UPS shut it down.
- Boot order matters: router and NAS first, then servers; use guest start delays, `x-systemd.automount` for network shares, and `Persistent=true` timers so missed jobs run.
- After every long outage: `zpool status`, `journalctl -b -1 -p warning`, check the clock (`timedatectl`), and that backups resumed.

## 5. Unreliable or limited internet
- CGNAT (common on 4G and many home lines): no inbound connections possible. Use Tailscale/WireGuard to a VPS, or an outbound tunnel (Cloudflare Tunnel) for public services; never depend on port forwarding.
- Dual WAN: fibre/ADSL plus a 4G router on the firewall with failover (gateway monitoring by ping to two public IPs). Keep 4G data caps in mind: exclude backups and updates from the failover path.
- Offsite backups over a slow uplink: first full upload can take weeks; seed it by carrying a disk, then incrementals. restic/borg deduplicate, so daily changes stay small. Limit bandwidth (`restic backup --limit-upload <KiB/s>`) so the family's video calls survive.
- Keep local mirrors/caches for heavy updates (apt-cacher-ng, a registry pull-through cache) when bandwidth is scarce.
- Monitoring from outside (a VPS or hosted pinger) tells you the line is down; local monitoring cannot.

## 6. Backup job with systemd and restic 0.19
```ini
# /etc/systemd/system/backup.service
[Service]
Type=oneshot
EnvironmentFile=/etc/restic/env      # RESTIC_REPOSITORY, RESTIC_PASSWORD_FILE; mode 600 root
ExecStartPre=/usr/local/bin/dump-db.sh
ExecStart=/usr/bin/restic backup --one-file-system /etc /srv /var/backups/db
ExecStartPost=/usr/bin/restic forget --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --prune
# /etc/systemd/system/backup.timer
[Timer]
OnCalendar=*-*-* 02:30
RandomizedDelaySec=15m
Persistent=true
[Install]
WantedBy=timers.target
```
- restic 0.19 exit codes: 0 ok, 3 = snapshot created but some source files unreadable or a source path missing; alert on anything but 0.
- Add `OnFailure=` to a notification unit and a dead-man ping on success.
- Monthly: `restic check --read-data-subset=5%`; quarterly: restore a full directory and a DB dump into a scratch VM and test them.
- Borg alternative: `borg 1.4.x` with a `borg serve --append-only` forced command on the backup host. Borg 2 is still in testing upstream: not for production.

## 7. Cost: cloud vs owned
Worksheet per month, 36-month horizon (fill with real numbers, not guesses):
| Line | Owned | Cloud |
|---|---|---|
| Hardware | (server + disks + UPS + spares) / 36 | instance price |
| Power | measured average watts x 730 h / 1000 x tariff per kWh | included |
| Network | home/business line share, static IP option | egress per GB, IPv4 address fees |
| Storage growth | new disks when 80% full | per GB-month, snapshots, backups |
| Your time | hours/month x your rate | fewer hours, but not zero |
| Risk | outages, theft, heat, power cuts | provider outages, price changes, account lockout |
Example arithmetic: a box averaging 60 W uses 60 x 730 / 1000 = 43.8 kWh/month; multiply by the tariff on your electricity bill (in Algeria, Sonelgaz tariffs are tiered by consumption, so use your marginal tier).
- Owned wins for steady, heavy, private workloads (CI runners, media, home automation, local LLMs, large datasets, lab VMs).
- Cloud/VPS wins for anything that must be reachable 24/7 by customers, when power or the line is unreliable, or when the data must survive a house fire without extra effort.
- Hybrid is usual: public front (VPS + proxy + uptime checks) and private heavy work at home connected by WireGuard/Tailscale.

## Sources
- Proxmox VE 9.3 release thread: https://forum.proxmox.com/threads/proxmox-virtual-environment-9-3-released.187799/
- Network UPS Tools (2.8.5, 2026-04-07): https://networkupstools.org/ ; upsmon.conf(5) on Debian 13: https://manpages.debian.org/trixie/nut-client/upsmon.conf.5.en.html
- restic 0.19 release notes: https://github.com/restic/restic/releases
- Borg release series: https://borgbackup.org/releases
