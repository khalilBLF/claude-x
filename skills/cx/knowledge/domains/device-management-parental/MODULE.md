# Parental controls and device management (ethical, lawful, transparent)

> Load when: building or configuring controls for devices a family, school or company is responsible for: content filtering with DNS (NextDNS, Pi-hole, AdGuard Home, dnsmasq), router rules (nftables/OpenWrt, separate kids SSID), Apple Screen Time API (`FamilyControls`, `ManagedSettings`, `DeviceActivity`), Apple MDM and declarative device management, `.mobileconfig` profiles, Android Family Link, `DevicePolicyManager`/device owner, Android Enterprise, `UsageStatsManager`, `VpnService` filters, screen-time limits, app approval, SafeSearch enforcement. Skip when: general MDM fleet ops for servers (`../linux-servers-networking/MODULE.md`), consent banners and children's data law details (`../privacy-compliance/MODULE.md`). Never for covert monitoring of another adult. Pairs with: `../mobile/MODULE.md`. Verified: 2026-12-21.

## Inspect first
1. Who is managed and by whom: a parent for their minor child, a school for its students' managed devices, an employer for company-owned devices. Anything else (a partner, spouse, ex, adult relative, an employee's personal phone without enrolment and notice) is out of scope: decline and offer consent-based alternatives (Rules 1).
2. Device ownership and platform: iPhone/iPad (Family Sharing? supervised?), Android (Family Link? work profile? device owner?), Windows (Microsoft Family Safety), Chromebook, consoles, smart TVs.
3. The actual goals, ranked: block adult content, limit time, approve app installs, bedtime, location sharing, purchase approval. Pick the least invasive control for each; surveillance of content is rarely the right answer.
4. Network: who controls the router, ISP DNS, mesh system, guest/kids SSID, IPv6 (router advertisements can hand out other DNS servers), mobile data (bypasses home network entirely).
5. Jurisdiction and age: children's data rules (COPPA under 13 in the US, GDPR art. 8 16 or lower by member state, Algeria Law 18-07 parental consent for minors) and store policies for the app you ship.
6. Existing tools already in place: built-in OS controls often cover 80% with zero code.

## Defaults
| Need | Default | When to deviate |
|---|---|---|
| Family, no code | OS controls first: Apple Screen Time with Family Sharing, Google Family Link, Microsoft Family Safety | build only for what they cannot do |
| Network filtering, hosted | NextDNS profile per child (DoH/DoT on device + router), parental-control category lists, SafeSearch and YouTube restricted mode enforced | self-host when logs must stay home |
| Network filtering, self-hosted | AdGuard Home or Pi-hole v6 (REST API under `/api`, groups per client) on the router or a small box | dnsmasq/Unbound + lists on OpenWrt |
| iOS/iPadOS app | Screen Time API: `FamilyControls` (iOS 15+, `.child` authorization approved by a parent in Family Sharing), `ManagedSettings` shields, `DeviceActivity` schedules; Family Controls entitlement must be approved for distribution | MDM for school or company devices |
| Android app | Visible app using `UsageStatsManager` (usage access) and a local `VpnService` DNS filter; Family Link for supervision features | device owner (custom DPC) only on family-owned dedicated devices provisioned at setup |
| School/company fleet | MDM: Apple School/Business Manager + MDM with declarative configurations; Android Enterprise through an EMM | none for consumer apps: the Android Management API is EMM-only and excludes monitoring-only solutions |
| Location | Platform sharing (Find My, Family Link location) with the child's knowledge | custom tracking only with visible indicator and short retention |

## Rules
1. Manage only devices you are responsible for, with the managed person informed: a minor in the user's care, or organization-owned devices with written notice. Covert monitoring of another adult is stalkerware, a crime in many jurisdictions and a hallmark of domestic abuse: refuse to build it, even if the request calls it "parental".
2. No covert features, ever: no hidden launcher icon, no disguised app name, no suppressed notifications, no uninstall traps built from obfuscation. Tamper resistance comes only from OS mechanisms (Family Controls child authorization, supervision, device owner, Family Link).
3. Prefer limits and blocks over surveillance: schedules, category blocks, app approval and time budgets work without reading content. Do not capture messages, keystrokes, screenshots, microphone, camera or notification text.
4. Tell the child, in age-appropriate words, what is controlled and why, and show it on the device (visible app, status screen, notification). Teens get more autonomy and fewer controls each year; plan the step-down.
5. Use the platform's privacy design as intended: Apple's `FamilyActivityPicker` returns opaque tokens; never try to resolve them to app names or usage of specific people outside the system reports.
6. Layer controls: OS controls on the device + filtering DNS on the device (works on mobile data) + router enforcement at home + account settings (SafeSearch, YouTube restricted mode, store age ratings). Any single layer is bypassable.
7. Close the known DNS bypasses on networks you control: answer `use-application-dns.net` negatively (NXDOMAIN or NOERROR without A/AAAA) so Firefox disables default-on DoH; answer `mask.icloud.com` and `mask-h2.icloud.com` with NXDOMAIN or no-answer quickly (never by dropping packets) so iCloud Private Relay reports itself unavailable on that network; redirect port 53 to the filter; block outbound DoT (853); block known DoH resolvers by list.
8. Use resolver-native SafeSearch enforcement (NextDNS, AdGuard Home) instead of hand-made CNAMEs; dnsmasq `cname=` only works for targets dnsmasq already knows.
9. Keep emergency calls and essential apps always allowed, and decide fail-open vs fail-closed explicitly for each layer (a dead DNS filter must not leave a child unable to call home).
10. Treat the parent dashboard as high-value data (children's locations and habits): MFA, encryption at rest, short retention (days, not years, for logs and locations), no shareable public URLs, audit access.
11. Follow store and platform policies: Apple requires the Family Controls distribution entitlement. Google Play allows monitoring apps only for parents of children or employers, never for anyone else "even with their knowledge and permission", and requires a persistent notification while running, a distinct icon, disclosure in the listing and the manifest flag `isMonitoringTool` (`child_monitoring` / `enterprise_management`); it restricts SMS/call-log and Accessibility use. The Android Management API is only for commercial EMMs, not monitoring-only products.
15. App-store age laws are live (Texas SB 2420 for new Apple Accounts since 2026-06-04; Utah and Louisiana in 2026; Brazil Digital ECA): read age from Apple's Declared Age Range API and Google's Play Age Signals API instead of asking for birthdates, re-request parental consent (PermissionKit) for significant changes, honour `RESCIND_CONSENT`, and never feed age signals to ads, profiling or analytics (Play terms forbid it).
12. Children's data: collect the minimum, get verifiable parental consent where the law requires it, no ads or profiling on children's data (`../privacy-compliance/MODULE.md`).
13. Time rules come from the OS (Screen Time, Family Link downtime): app-level timers are defeated by changing the clock or killing the app.
14. Test bypasses before calling it done: mobile data, another browser with DoH, VPN apps, guest Wi-Fi, IPv6 DNS, factory reset, a new user profile, a relative's device.

**Expert moves.** (a) Start with OS controls and measure the gap before coding; (b) a separate kids SSID/VLAN lets you enforce DNS and block 853 without touching adults' devices; (c) per-device DNS profiles (one NextDNS profile or AdGuard client per child) make logs and rules per child instead of per house; (d) block categories, not lists of sites you found yourself; (e) never rely on DNS on mobile data: install the DNS profile/Private DNS on the device; (f) design the transparency screen first, then the controls; (g) review with the child every few months and drop outgrown controls.

## Patterns
**Network filter signals (dnsmasq on OpenWrt or a Pi).**
```
# /etc/dnsmasq.d/family.conf  -- empty address= answers NXDOMAIN
address=/use-application-dns.net/        # Firefox: disable default DoH on this network
address=/mask.icloud.com/                 # iCloud Private Relay: report unavailable
address=/mask-h2.icloud.com/
server=<filtering upstream IP>            # or forward to AdGuard Home / Pi-hole
```
**Router enforcement for the kids network (nftables).**
```
table inet kids {
  chain pre { type nat hook prerouting priority dstnat;
    iifname "br-kids" meta l4proto { tcp, udp } th dport 53 redirect to :53 }
  chain fwd { type filter hook forward priority filter;
    iifname "br-kids" meta l4proto { tcp, udp } th dport 853 reject }
}
```
Also disable or filter IPv6 RDNSS/DHCPv6 DNS on that network, or the clients learn the ISP resolver.

**Screen Time API (Swift).**
```swift
try await AuthorizationCenter.shared.requestAuthorization(for: .child) // parent approves on child's device
let store = ManagedSettingsStore()
store.shield.applications = selection.applicationTokens               // from FamilyActivityPicker
store.shield.applicationCategories = .specific(selection.categoryTokens)
try DeviceActivityCenter().startMonitoring(.init("school"),
  during: DeviceActivitySchedule(intervalStart: DateComponents(hour: 8), intervalEnd: DateComponents(hour: 15), repeats: true))
```
A `DeviceActivityMonitor` extension applies or clears shields in `intervalDidStart`/`intervalDidEnd`.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Blocked sites still open in Firefox/Chrome | Browser DoH to a public resolver | Canary domain NXDOMAIN, enterprise policy `DnsOverHttpsMode`, block DoH endpoints, device-level DNS profile |
| Filter works at home, not on 4G | DNS set only on the router | DNS profile / Android Private DNS on the device; OS controls |
| iPhone ignores home DNS filter | iCloud Private Relay | NXDOMAIN fast for `mask.icloud.com`, `mask-h2.icloud.com`; Screen Time content limits |
| Kids bypass via VPN app | VPN apps allowed | App approval (Ask to Buy, Family Link), block VPN category in DNS, OS restrictions |
| Some devices skip the filter | IPv6 DNS from router advertisements, hard-coded 8.8.8.8 | Disable/override RDNSS, redirect port 53, block 853 |
| Screen Time app fails App Store review or authorization errors | Missing distribution entitlement, wrong authorization type | Request Family Controls distribution entitlement; `.child` within Family Sharing |
| Android app rejected or removed from Play | Undisclosed monitoring, hidden icon, SMS/Accessibility misuse | Visible app, disclosure, minimal permissions, follow Play policy |
| Time limits bypassed by changing the clock | App-level timers | OS downtime/limits; server time |
| Child locked out of emergency contact | Fail-closed without exceptions | Always-allowed phone/contacts; documented fallback |
| Play removes the app or Play Protect warns | `isMonitoringTool` missing, no persistent notification, hidden screens | manifest flag, notification, distinct icon, listing disclosure |
| YouTube breaks on the kids network | CNAMEd bare `youtube.com` or extra hosts | CNAME only the five documented hosts to `restrict(moderate).youtube.com` |
| Texas teen cannot open the app after an update | parent consent revoked or significant change unapproved | PermissionKit flow, handle `RESCIND_CONSENT`, keep age rating current |

## Security
- The management plane is the jackpot: parent accounts, MDM servers, DNS admin panels need MFA and must not be exposed to the internet (Pi-hole/AdGuard admin on LAN or VPN only).
- MDM push certificates, enrollment tokens, DPC signing keys and `.mobileconfig` signing identities are secrets; profiles never embed Wi-Fi or account passwords in plain text when avoidable.
- Location, browsing logs and schedules of children are sensitive: encrypt, minimize, short retention, no third-party analytics SDKs in the child app.
- Spyware-like code paths (Accessibility keylogging, notification scraping, SMS reading, background mic/camera) are both unethical here and malware signatures: probes flag them.

## Performance
- DNS filtering adds one lookup hop: run the resolver on the LAN or close by, with caching; large blocklists in Pi-hole/AdGuard are fine on a Pi-class device.
- `DeviceActivity` extensions have tight memory and time limits: keep them small, no networking-heavy work.
- Android `VpnService` filters must route only DNS (a single fake DNS IP), not all traffic, or battery and speed suffer.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain device-management-parental` | no high findings |
| Canary and relay | `dig use-application-dns.net @<filter>`; `dig mask.icloud.com @<filter>` | NXDOMAIN or no answer = PASS |
| Blocking | `dig <known-adult-test-domain> @<filter>` returns the block answer; from a kids-SSID client `dig @8.8.8.8 example.com` is redirected | PASS/FAIL |
| DoT blocked | `kdig -d @1.1.1.1 +tls example.com` from kids network | timeout/refused = PASS |
| Bypass matrix | mobile data, Firefox, Chrome secure DNS, VPN app, guest Wi-Fi, IPv6 | each row documented |
| iOS | run on a real device signed in to a Family Sharing child account, approve from the parent | PASS/FAIL; no device -> `NOT_RUN(unavailable)` |
| Transparency | the child-facing screen lists every active control | reviewed |

## Review checklist
- [ ] Managed person is a minor in the user's care or an org device with notice; no covert monitoring of adults.
- [ ] App visible, honest name, visible indicator; no hidden icon or suppressed notifications.
- [ ] Limits/blocks preferred; no content capture (messages, keystrokes, screen, mic).
- [ ] DNS bypasses closed on controlled networks; device-level DNS for mobile data.
- [ ] Emergency access always allowed; fail-open/closed decided per layer.
- [ ] Parent dashboard secured (MFA, encryption, short retention).
- [ ] Store/platform policies (Play `isMonitoringTool`, notification, icon) and children's data law checked; age via Declared Age Range / Play Age Signals.
- [ ] Bypass matrix tested and documented.

## Go deeper
- `dns-network-filtering.md`: open for NextDNS, AdGuard Home, Pi-hole v6 and OpenWrt setups, per-child profiles, the full bypass matrix and how to close each hole, SafeSearch enforcement, logs and retention.
- `platform-controls.md`: open for Apple Screen Time API and MDM/declarative management, Android options (Family Link, UsageStats, VpnService, device owner, Android Enterprise limits), Windows and Chromebook, store policies.
- `ethics-consent-law.md`: open for deciding what not to build, consent and transparency design by age, stalkerware red flags, children's data rules, handling requests to monitor adults.

## Sources
- https://developer.apple.com/documentation/familycontrols
- https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.developer.family-controls
- https://developer.apple.com/documentation/managedsettings
- https://developer.apple.com/documentation/deviceactivity
- https://developer.apple.com/documentation/devicemanagement
- https://developer.apple.com/support/prepare-your-network-for-icloud-private-relay/
- https://support.mozilla.org/en-US/kb/canary-domain-use-application-dnsnet
- https://developers.google.com/android/management/introduction
- https://developers.google.com/android/management/permissible-usage
- https://docs.pi-hole.net/api/
- https://support.google.com/googleplay/android-developer/answer/9888380
- https://developer.apple.com/support/age-assurance
- https://knowledge.workspace.google.com/admin/youtube/control-youtube-content-available-to-users
