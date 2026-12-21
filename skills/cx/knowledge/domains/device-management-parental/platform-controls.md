# Platform controls: Apple, Android, Windows, ChromeOS

> Read when: building a parental-control or school/company device app, choosing between OS features, Screen Time API, MDM, Family Link, Android device owner or Android Enterprise, or getting such an app through App Store / Google Play review. Verified: 2026-12-19 (Apple developer documentation for Family Controls, its entitlement, Managed Settings, Device Activity and Device Management; Google Android Management API introduction and permissible-usage pages).

## 1. Apple (iOS, iPadOS, Mac Catalyst)
**Screen Time API: three frameworks used together.**
- `FamilyControls` (iOS/iPadOS 15+): authorization. `.child`: a parent or guardian in the same Family Sharing group approves on the child's device; while an app is authorized this way the child cannot delete it, and cannot sign out of iCloud while at least one such app is authorized. `.individual`: the device owner authorizes for self-control, confirmed with biometrics. Authorization attempts always fail for iPad/iPhone apps running on visionOS.
- `ManagedSettings`: apply restrictions (shield apps, categories and web domains; limit media; restrict purchases; lock passcode settings). `ManagedSettingsUI` customizes shield screens.
- `DeviceActivity`: schedules and thresholds monitored by an app extension, with callbacks before a schedule starts/ends or a threshold is reached; usage reports through a report extension, rendered by the system, so your app never sees raw per-app usage of the child.
- Entitlement: `com.apple.developer.family-controls` must be present before calling `requestAuthorization`/`revokeAuthorization`; adding the capability sets it for development, but App Store distribution needs Apple's approval of the entitlement. Request it early: it gates launch.
- Privacy by design: `FamilyActivityPicker` returns opaque `ApplicationToken`/`ActivityCategoryToken`/`WebDomainToken` values. Store and send them back to the system; do not try to map them to names or ship them to your server for analysis.
- Design: put schedules (school hours, bedtime) in `DeviceActivity`, shields in `ManagedSettingsStore`, and keep the parent UI in the parent's app (both devices in the same Family Sharing group).

**MDM for schools and companies.**
- Organization-owned devices enroll through Apple School Manager or Apple Business Manager into an MDM; users can also enroll their own devices (user enrollment keeps personal data separate).
- Management uses the MDM protocol, declarative configurations and configuration profiles; declarative management lets devices apply settings and report status changes themselves instead of being polled. Prefer declarations for new work.
- Supervision (via automated enrollment or Apple Configurator) unlocks stronger restrictions; it is for organization- or family-owned devices set up for that purpose, disclosed to the user.
- Profiles (`.mobileconfig`) are signed and scoped; avoid embedding passwords; removal restrictions on supervised devices are an OS feature, not something to fake.

## 2. Android
| Mechanism | Who it is for | What it can do | Cost |
|---|---|---|---|
| Google Family Link | parents of children with supervised Google accounts | app approvals, screen time, downtime, location, content settings | no third-party API: you configure, you do not program it |
| Visible third-party app with `UsageStatsManager` | consumer parental apps | read app usage after the user grants Usage Access in settings | aggregate data only; no blocking by itself |
| `VpnService` local DNS filter | consumer filtering apps | filter DNS on the device, on any network | user consent dialog, persistent key icon; only one VPN at a time (conflicts with real VPNs); route only the DNS address |
| Device owner (custom DPC via `DevicePolicyManager`) | a family-owned device provisioned as dedicated/managed at setup | uninstall blocking, user restrictions (factory reset, unknown sources), global Private DNS host, lock task (kiosk) | only on a freshly reset device (QR/NFC provisioning; `adb shell dpm set-device-owner` for testing); visible "device is managed" notices |
| Android Enterprise via the Android Management API | commercial EMMs managing organizations' devices | work profiles, fully managed and dedicated devices; Android Device Policy is the only compatible DPC | EMM-only by policy; monitoring-only solutions and device-financing lockers are not permitted |
| Accessibility service | assistive features | reading screen content | Play restricts it to declared, disclosed purposes; reading the child's messages through it is spyware behaviour |
Rules of thumb:
- A consumer parental app on Play combines Family Link guidance + a visible app using usage stats + an optional VPN DNS filter, with a persistent, honest disclosure.
- Never request SMS, call-log or notification-listener access to read a child's conversations; Play restricts those permissions and they turn the app into stalkerware.
- Background location needs a visible justification and a foreground notification while tracking; prefer the platform's family location sharing.

## 3. Windows, ChromeOS, consoles, TVs
- Windows: Microsoft Family Safety for child accounts (screen time, content filters for Edge, app/game limits, activity reports); organizations use Intune/Entra ID. Local admin rights for a child defeat everything: give children standard accounts.
- ChromeOS: child accounts supervised through Family Link; schools manage through the Google Admin console.
- Game consoles and smart TVs: use their built-in family settings (age ratings, spending limits, play time) and network DNS on the kids SSID; most cannot install profiles.

## 4. Store review and policy traps
| Store | Trap | Do instead |
|---|---|---|
| App Store | Screen Time features without the approved Family Controls distribution entitlement | apply for it with a clear parental use case before building the release pipeline |
| App Store | Using MDM or VPN capabilities for consumer monitoring | Screen Time API for families; MDM only for organizations with enrollment and disclosure |
| Google Play | Undisclosed monitoring, hidden icon, misleading name | visible app, store listing and in-app disclosure of every monitored item |
| Google Play | SMS/call-log permissions, accessibility to read content | drop them; use usage stats and DNS filtering |
| Android Management API | Building a consumer parental product on it | Family Link, device owner on family devices, or a commercial EMM relationship |

Google Play's Stalkerware / monitoring-app rules (Malware policy + Device and Network Abuse page, read 2026-12-21): only apps built and marketed solely for parents monitoring their children or enterprises managing individual employees qualify, and they "cannot be used to track anyone else (a spouse, for example) even with their knowledge and permission". They must not present as spying or secret surveillance, must not hide or cloak tracking, must show a persistent notification whenever running plus a distinct icon, must disclose monitoring in the store description, and must declare `<meta-data android:name="isMonitoringTool" android:value="child_monitoring" />` (or `enterprise_management`, `other`) in the manifest of every version code on every track; Play checks the value against the listing and Play Protect warns the device user that a monitoring app is installed.

## 4b. Age assurance APIs and app-store laws (2026)
| Item | Fact (source, date read 2026-12-21) | Engineering consequence |
|---|---|---|
| Apple Declared Age Range API | iOS/iPadOS 26; returns age band/category, verification method, whether parental controls are on, eligibility for age features; 26.2 SDK adds eligibility fields and sandbox tests; 26.4 adds regulatory-feature checks and significant-update acknowledgement sheets; 26.5 replaces `paymentChecked`/`governmentIDChecked` with `confirmed` (Apple age-assurance Q&A) | gate features on the returned band, rebuild with the newest SDK, never store or infer exact birthdates you were not given |
| Apple PermissionKit significant change | request parental consent again before a "significant" update; revocation stops the app from launching and sends App Store Server Notification `RESCIND_CONSENT` | define "significant" with counsel; handle the notification by suspending the child's account data flows |
| Texas SB 2420 | enforcement was enjoined in Dec 2025, the injunction was lifted, and Apple applies the law to new Texas Apple Accounts from 2026-06-04: under-18 users need a guardian's consent for downloads, In-App Purchases and significant changes; age categories under 13, 13-15, 16-17, 18+ | keep the App Store age rating current (a rating change counts as significant); adopt `appstore.ageRatingCode` in StoreKit |
| Utah, Louisiana | similar app-store laws taking effect in 2026 (Apple developer news) | same API surface; check each statute's date with counsel |
| Google Play Age Signals API | returns signals for Brazil (Digital ECA) since 2026-03-17 and for eligible Texas accounts created after 2026-05-28; older client v0.0.4 lists California starting January 2027; terms: use only to provide age-appropriate experiences, never for ads, marketing, profiling or analytics, only by the requesting app | separate the age-signal code path from analytics SDKs; misuse can get API access terminated and apps removed |

## 5. Symptom -> first three checks
| Symptom | Check |
|---|---|
| `requestAuthorization(for: .child)` fails | child not in a Family Sharing group with the approving parent; entitlement missing; running on visionOS |
| Shields not applied at schedule start | `DeviceActivityMonitor` extension not embedded or crashing (memory limit); schedule components wrong; store name mismatch |
| Android filter stops after reboot | VPN not set as always-on; app killed by battery optimizer; another VPN took over |
| Device-owner provisioning fails | device has accounts/not factory reset; DPC not signed as expected; wrong component name |
| Child uninstalls the app | not authorized as `.child` (iOS); no uninstall block or Family Link approval (Android) |

## Sources
- Apple, Family Controls: https://developer.apple.com/documentation/familycontrols (facts)
- Apple, Family Controls entitlement: https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.developer.family-controls (facts)
- Apple, Managed Settings: https://developer.apple.com/documentation/managedsettings (facts)
- Apple, Device Activity: https://developer.apple.com/documentation/deviceactivity (facts)
- Apple, Device Management: https://developer.apple.com/documentation/devicemanagement (facts)
- Google, Android Management API introduction: https://developers.google.com/android/management/introduction (facts)
- Google, Android Management API permissible usage: https://developers.google.com/android/management/permissible-usage (facts)
- Google Play, Malware policy (stalkerware section): https://support.google.com/googleplay/android-developer/answer/9888380 (facts)
- Google Play, isMonitoringTool flag: https://support.google.com/googleplay/android-developer/answer/12955211 (facts)
- Apple, age assurance frameworks Q&A: https://developer.apple.com/support/age-assurance (facts)
- Apple developer news on Texas SB 2420 (2025-12-23 pause, 2026-06-03 update): https://developer.apple.com/news/?id=sg176nne (facts)
- Google, Play Age Signals overview: https://developer.android.com/google/play/age-signals/v4/overview (facts)
