# DNS and network filtering for families and schools

> Read when: setting up or debugging NextDNS, AdGuard Home, Pi-hole v6, OpenWrt/dnsmasq or another filtering resolver; giving each child their own rules; enforcing SafeSearch; closing DNS bypasses (browser DoH, Private Relay, VPNs, IPv6, mobile data); choosing log retention. Verified: 2026-12-19 (Mozilla canary-domain article; Apple Private Relay network guide; Pi-hole API docs).

## 1. Architecture choices
| Option | Strengths | Weak spots |
|---|---|---|
| Hosted filtering resolver (NextDNS, Cloudflare for Families 1.1.1.3, CleanBrowsing) | works on and off home Wi-Fi when set on the device (DoH/DoT profile, Android Private DNS), category lists maintained for you, per-profile logs | third party sees DNS queries; pick the shortest log retention |
| Self-hosted (AdGuard Home, Pi-hole v6) | logs stay home, per-client groups, local API | only covers devices that use it; home network only unless exposed through a VPN |
| Router-only (OpenWrt dnsmasq + lists) | no extra box | weakest per-child control; bypassed on mobile data |
| OS controls (Screen Time, Family Link) | follow the device everywhere, app-level control | not a web filter for every browser in every case: combine |
Typical solid setup: OS controls + device-level filtering DNS per child + router enforcement on a kids SSID.

## 2. One identity per child
- Hosted resolvers identify a profile by the DoH URL path or the DoT hostname: install the child's profile on the child's device so rules and logs are per child, not per house.
- AdGuard Home: persistent clients by IP, MAC or ClientID (ClientIDs travel in the DoH path or DoT subdomain), each with its own blocked services, SafeSearch and filtering lists.
- Pi-hole v6: groups and clients; the REST API exposes `/api/groups` (list, create, update, delete) and most endpoints need authentication; full self-hosted API docs at `http://pi.hole/api/docs` on the instance. v6 dropped lighttpd/PHP for a built-in web server and keeps settings in `/etc/pihole/pihole.toml`.
- DHCP reservations keep children's devices on stable IPs when clients are identified by IP; MAC randomization on iOS/Android ("private Wi-Fi address") changes MACs per network, so prefer ClientID or IP reservation per SSID.

## 3. Bypass matrix (test every row)
| Bypass | What happens | Close it with |
|---|---|---|
| Firefox default DoH | browser resolves through its own provider | answer `use-application-dns.net` with NXDOMAIN/SERVFAIL or NOERROR without A/AAAA (applies only to users on default DoH, not those who enabled DoH themselves); managed devices: enterprise policy |
| Chrome/Edge secure DNS | automatic mode upgrades only when the system resolver offers DoH, custom mode uses any provider | on managed devices policy `DnsOverHttpsMode` = off; block known DoH endpoints by list |
| iCloud Private Relay | Safari DNS and traffic go through Apple relays | resolver answers `mask.icloud.com` and `mask-h2.icloud.com` with NXDOMAIN or no-error-no-answer, fast (no timeouts, no silent drops); user sees a "not available on this network" alert |
| Android Private DNS / DoT | queries go to port 853 | block outbound 853 on the kids network; in "Automatic" mode Android falls back to plain DNS, in strict hostname mode it fails: set the child's device to the filter's DoT hostname |
| Hard-coded resolvers (8.8.8.8 in apps) | port 53 to the internet | NAT-redirect all port 53 from the kids network to the filter |
| IPv6 DNS from router advertisements / DHCPv6 | clients learn the ISP resolver over IPv6 | advertise only the filter's IPv6 address, or disable IPv6 DNS on the kids network |
| VPN apps, proxies, Tor | everything tunneled | app approval (Ask to Buy, Family Link), DNS category blocking of VPN/proxy services, OS restrictions |
| Mobile data, friends' or school Wi-Fi | home network not involved | device-level DNS profile + OS controls |
| Search engines and video | adult results, image search | SafeSearch enforcement in the resolver; YouTube restricted mode |
| New browser, in-app browsers | different DNS paths | OS-level filtering and app approval |
| Factory reset or new user profile | controls gone | supervision (Apple), device owner or Family Link supervision (Android) |

## 4. SafeSearch and restricted modes
- Use the resolver's built-in enforcement (NextDNS parental control, AdGuard Home "enforce safe search"); it maps search domains to the providers' safe endpoints and updates when providers change. The providers' own documented targets (verified 2026-12-21): Google: `www.google.com` (and the regional Google domains children use) CNAME `forcesafesearch.google.com`; YouTube: exactly `www.youtube.com`, `m.youtube.com`, `youtubei.googleapis.com`, `youtube.googleapis.com`, `www.youtube-nocookie.com` CNAME `restrict.youtube.com` (strict) or `restrictmoderate.youtube.com` (moderate), never other YouTube hosts such as bare `youtube.com` (Google warns YouTube may break); or, on a proxy, add the header `YouTube-Restrict: Strict|Moderate` to those five hosts; Bing: `www.bing.com` and `edgeservices.bing.com` (Edge sidebar) CNAME `strict.bing.com`, never by IP.
- dnsmasq `cname=` only aliases names dnsmasq itself knows, so it cannot point `www.google.com` at an external safe host; hard-coding the safe host's IP breaks when it changes.
- SafeSearch at DNS level does not cover every search provider or app; block the ones that cannot be forced.

## 5. Router enforcement (kids SSID / VLAN)
- Put children's devices on their own SSID/VLAN: rules apply to that interface only, adults keep normal DNS, guests are not affected.
- Redirect TCP/UDP 53 to the filter; reject TCP/UDP 853; drop known DoH resolver IPs by list if needed (lists age, so prefer canary + policies + device profiles).
- Make the filter the only DNS handed out by DHCP and RA on that network.
- Schedules: Wi-Fi off or internet paused at night for that SSID is simpler and more honest than per-site tricks.

## 6. Logs, retention and the child's privacy
- DNS logs reveal health searches, friendships and sexuality: keep the shortest retention that serves the purpose (hours to days), prefer aggregate statistics over per-query views for older children, and never forward logs to third-party analytics.
- Tell the child the network is filtered and logged, and for how long.
- Restrict admin access: AdGuard Home/Pi-hole admin on LAN or VPN only, strong password, no port forwarding of the admin UI.

## 7. Failure behaviour
- If the self-hosted filter dies, every device on the network loses DNS: run two resolvers (or the router as a fallback that also filters), monitor them, and keep a documented "turn filtering off" switch for the parent.
- Fail-closed on the kids network is acceptable only if phones still have mobile data for emergencies.

## 8. Symptom -> first three checks
| Symptom | Check |
|---|---|
| One child's device unfiltered | device uses its own DNS (Private DNS, profile, VPN); IPv6 DNS; MAC changed |
| Everything blocked after setup | filter upstream unreachable; overlapping blocklists with allowlist missing; DNS rebinding protection on a local name |
| Sites load slowly | resolver far away, no cache; DoH to a distant hosted resolver; huge regex lists on a weak device |
| Private Relay alert on parents' iPhones too | canary rules applied to the whole LAN instead of the kids SSID |

## Sources
- Mozilla, canary domain use-application-dns.net: https://support.mozilla.org/en-US/kb/canary-domain-use-application-dnsnet (facts)
- Apple, prepare your network for iCloud Private Relay: https://developer.apple.com/support/prepare-your-network-for-icloud-private-relay/ (facts)
- Pi-hole API docs: https://docs.pi-hole.net/api/ (facts)
