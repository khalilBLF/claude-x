# OTA updates, boot fallback, read-only rootfs and flash wear

> Read when: designing or fixing device updates (RAUC, SWUpdate, Mender, Raspberry Pi tryboot, U-Boot boot counters), making the root filesystem read-only, choosing storage, or chasing SD/eMMC corruption and wear. Verified: 2026-12-19.

## 1. Partition layout that survives everything
```
mmcblk0p1  boot (FAT, firmware/kernel/DTBs or U-Boot)      ~256 MB
mmcblk0p2  rootfs A (ext4 ro or squashfs+verity)            1-4 GB
mmcblk0p3  rootfs B (same size as A)                        1-4 GB
mmcblk0p4  data (ext4/f2fs, rw, noatime)                    rest
```
- Slots are symmetric; size each for the next 3-5 years of image growth (repartitioning in the field is the riskiest operation you can ship).
- Kernel and DTB live inside each rootfs slot (or in per-slot boot partitions) so the kernel and userspace always switch together. A shared boot partition updated in place is a single point of bricking.
- `/data` holds everything that must persist: app state, device identity, network config, logs if persistent. Factory reset = reformat `/data`.

## 2. Boot selection and fallback
The update writes the inactive slot, then sets "try B once". The bootloader decrements a counter on every attempt; userspace marks the slot good after a health check; if the counter hits zero, the bootloader returns to A.

| Bootloader | Mechanism |
|---|---|
| U-Boot | Environment `BOOT_ORDER` + per-slot remaining tries (RAUC/SWUpdate integration scripts), or generic `bootcount` + `bootlimit` + `altbootcmd`; `upgrade_available` gates counting. Keep the env redundant (two copies) so a power cut during `fw_setenv` is safe |
| Raspberry Pi firmware | `autoboot.txt` on the first FAT partition with `tryboot_a_b=1` and `boot_partition=N`; `sudo reboot '0 tryboot'` boots the try configuration once; commit by rewriting `autoboot.txt` after the health check |
| GRUB / EFI | `grubenv` variables or EFI boot entries with one-shot `BootNext` (x86 and some ARM servers) |

Health check that decides mark-good: app service active for N seconds, watchdog not fired, network or update server reachable, data partition mounted rw. Then run `rauc status mark-good` (or the tool's equivalent) from a systemd unit ordered after those checks. RAUC 1.14 added `prevent-late-fallback` to control whether marking good also disables fallback to the old slot.

Also arm the hardware watchdog (`RuntimeWatchdogSec=` in `/etc/systemd/system.conf` or a kernel watchdog daemon): a kernel hang on the new slot must reset the board so the counter can do its job.

## 3. Choosing an update framework
| | RAUC | SWUpdate | Mender |
|---|---|---|---|
| Model | Image-based A/B slots, bundles signed with X.509 (CMS) | Flexible: images, files, scripts, handlers described in `sw-description` | Client + server (hosted or self-hosted), artifacts, update modules |
| Server | Any HTTP(S) server or hawkBit via `rauc-hawkbit-updater` | Built-in hawkBit suricatta client, web UI for local updates | Mender server/hosted with fleet UI, deployments, phased rollout |
| Integration | `meta-rauc`, Buildroot package; `system.conf` with slots and `bootloader=` | `meta-swupdate`, Buildroot package | `meta-mender`, mender-convert for Debian/Raspberry Pi OS images |
| Notable 2025-2026 | 1.15 (Nov 2025): `allowed-signer-cns`, `rauc resign`, `emptyfs` image type; 1.15.2 (Mar 2026): fixes CVE-2026-34155 (plain bundles > 2 GiB signed over only the first bytes) | Calendar versions (2026.12.1 latest); Lua handlers, delta via zchunk handler | Client 6.0 (Mar 2026, a bundle version that now moves with any subcomponent; `mender-update` itself is 5.2.x): docker-compose update module, `RetryDownloadCount`, rate-limit handling |
| Best for | Product teams owning the image, minimal moving parts | Unusual layouts, partial updates, MCU co-processor updates via handlers | Fleets needing a management UI quickly, mixed rootfs + container updates |

RAUC specifics worth knowing:
- Bundle formats: `plain` (original), `verity` (dm-verity protected, required for HTTP(S) streaming and adaptive updates), `crypt` (encrypted). Use `verity` or `crypt` for new products.
- Streaming (since 1.7) installs from HTTP(S) without storing the bundle locally; adaptive updates (since 1.8) fetch only changed blocks via a block-hash-index.
- `compatible=` in `system.conf` must match the bundle; it stops a bundle for board X installing on board Y.
- Check a bundle offline: `rauc info --keyring=ca.pem bundle.raucb`.

SWUpdate specifics:
- `sw-description` lists images with `device`, `type` (e.g. `raw`, `ubivol`, `archive`), `sha256`; signed descriptions verify every image by hash.
- Selections like `stable,copy1` / `stable,copy2` express A/B targets; the bootloader env update is part of the transaction.

Mender specifics:
- On the device: `mender-update install <artifact>`, reboot, then commit (automatic on successful boot with the client daemon, or `mender-update commit` in standalone mode); failure before commit rolls back.
- Sign artifacts (`mender-artifact sign`) and set the verification key on devices; otherwise anyone who can reach the server API with credentials can push code.

## 4. Rollout discipline
- Stages: lab bench -> internal devices -> 1% -> 10% -> 100%, with automatic halt on failed-update or crash-rate thresholds.
- Never skip versions you have not tested as upgrade paths; keep the bootloader and update client compatible with N-1 and N+1.
- Ship a deliberately broken build to a bench device every release cycle to prove rollback still works.
- Bootloader updates: avoid unless required; if needed, only with a redundant/recovery bootloader mechanism the SoC supports.

## 5. Read-only root filesystem
Things that want to write on a "normal" Linux and where to put them:
| Path | Solution |
|---|---|
| `/var/log`, journal | journald `Storage=volatile` + `RuntimeMaxUse=`; forward to a remote collector |
| `/tmp`, `/var/tmp`, `/run` | tmpfs |
| `/etc/machine-id` | Generate on first boot into `/data` and bind-mount, or let systemd handle an empty/uninitialized file per its docs |
| SSH host keys | Generate on first boot into `/data/ssh`, point `HostKey` there |
| Network config (NetworkManager connections, wpa_supplicant) | `/data` + bind mount or symlink |
| Hostname, timezone | Set at build time, or `/data` + bind mount |
| App state, SQLite | `/data/<app>` with `ReadWritePaths=` in the unit |
| Package manager | Not on a ro image; updates replace the slot |

Implementation: Yocto `IMAGE_FEATURES += "read-only-rootfs"` (plus `overlayfs-etc` if you need a writable `/etc` overlay backed by `/data`); Buildroot: leave `BR2_TARGET_GENERIC_REMOUNT_ROOTFS_RW` unset; Raspberry Pi OS prototypes: `raspi-config` overlay file system.

## 6. Flash wear and storage choice
- SD cards: consumer cards have limited wear leveling and large erase blocks; many small writes (log lines, SQLite commits, `atime` updates) cause high write amplification. Industrial cards (pSLC, power-loss protection) cost more and last far longer.
- eMMC: better controllers and wear leveling; check health with `mmc extcsd read /dev/mmcblk0` (life-time estimate fields and pre-EOL info) from `mmc-utils`. Many eMMC parts can be configured into pSLC/enhanced mode for a partition (one-time, reduces capacity).
- NVMe (Pi 5 via PCIe, CM5 carriers): best endurance and SMART data (`smartctl -a /dev/nvme0`).
- Raw NAND: use UBI + UBIFS (or squashfs on UBI volumes); never ext4/FAT on raw NAND.
- Budget: measure sectors written on a representative device (`/proc/diskstats`, field 10 = sectors written, 512 B units) over 24 h; daily bytes x write amplification (assume 2-10x for small random writes on SD) x years must stay well under the card's rated endurance.
- Mount options: `noatime` everywhere; ext4 `commit=` raised (e.g. 30-60 s) on data partitions trades durability window for fewer writes; f2fs is designed for flash.
- No swap on SD/eMMC; if memory is tight use zram.

## 7. Power-loss-safe writes
- Replace files atomically: write a temp file in the same directory, `fsync` it, `rename` over the target, `fsync` the directory. Python: write, `f.flush(); os.fsync(f.fileno())`, `os.replace(tmp, path)`, then fsync the dir fd.
- SQLite: WAL mode; `synchronous=FULL` for data you cannot lose, `NORMAL` when losing the last transactions on power loss is acceptable (WAL keeps the DB consistent either way).
- Avoid partial config writes from shell (`echo x > file`): same temp + rename pattern.
- A supercap or UPS HAT with a shutdown signal (GPIO -> `systemctl poweroff`) is cheaper than field returns when the product loses power often.
- Kernel cmdline `fsck.repair=yes` (systemd-fsck) fixes the data partition at boot instead of stopping in emergency mode.

## 8. Symptom -> first checks
| Symptom | First checks |
|---|---|
| Device boots old version after update | Mark-good never ran (unit ordering, health check failing), counter exhausted, `compatible` mismatch |
| Boot loop after update | Watchdog/counter not armed, kernel+DTB not switched with rootfs, `/data` mount missing in new image |
| "Read-only file system" errors in app | App writes outside `/data`; check `ReadWritePaths=` and bind mounts |
| Filesystem corruption after outages | rw root, no journal on data, writes without fsync+rename, cheap SD |
| Card dies in < 1 year | Persistent verbose logging, swap, SQLite with many tiny transactions, `atime` |
| Update download restarts forever on cellular | No resume/streaming; use RAUC streaming/adaptive or Mender `RetryDownloadCount`, smaller deltas |

## Sources
- https://rauc.readthedocs.io/en/stable/changes.html (RAUC 1.7-1.15.2 changes)
- https://mender.io/blog/mender-client-6.0-released (Mender client 6.0)
- https://www.raspberrypi.com/documentation/computers/configuration.html (config files location)
Facts only; prose is original.
