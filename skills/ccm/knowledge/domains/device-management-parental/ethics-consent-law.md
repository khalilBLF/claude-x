# Ethics, consent and law for device monitoring

> Read when: a request involves monitoring a person's device, deciding which controls fit a child's age, writing the transparency and consent flow, handling requests that look like stalkerware, helping someone check their own phone for spyware, or reviewing an existing "parental" app for covert features. Engineering guidance, not legal advice. Verified: 2026-12-19 (Apple Family Controls documentation on parental authorization; Google Android Management API permissible usage).

## 1. Build or decline
| Request | Answer |
|---|---|
| Parent wants limits, filtering, app approval for their young child | build: OS controls first, then filtering DNS, visible app |
| Parent wants to read a teenager's private messages or record calls | decline the covert capture; offer transparent controls, aggregate reports, location sharing the teen knows about, and a conversation plan |
| Partner, spouse, ex, or adult relative's phone, "without them knowing" | decline: covert monitoring of an adult is stalkerware and illegal in many jurisdictions; offer consent-based sharing (both sides opt in, both can see and stop it) |
| Employer, company-owned devices, written policy | build with MDM/Android Enterprise, disclosure, least data, no personal content |
| Employer, employee's personal phone | only a work profile / user enrollment that separates work data; never full-device monitoring |
| School, school-owned devices | build with MDM and published policy; home use rules disclosed to families |
| Person asks how to check their own phone for spyware or tracking | help (section 6) |
If unsure whether the managed person is a minor in the user's care, ask before building.

## 2. Red flags in requirements (any one means the design is covert)
- "The child/person must not know", hide the app icon, disguise the app name, suppress notifications, survive uninstall by obfuscation.
- Read WhatsApp/SMS/Instagram messages, capture keystrokes, take screenshots or screen recordings, record calls or ambient audio, turn on the camera remotely.
- Install remotely or "on any phone without touching it"; root/jailbreak required.
- Send data to the requester without any indicator on the device.
Each of these is also a malware signature: stores remove such apps and the probes in this domain flag the code patterns.

## 3. Controls by age (guidance, not law)
| Age band | Fit | Transparency |
|---|---|---|
| Under ~8 | parent-set device, curated apps only, strict filtering, short schedules | explain in simple words; parent present |
| ~8-12 | app approval, time budgets, bedtime, filtering, location sharing for safety | visible status screen: what is limited and when; a "request more time/an app" button |
| ~13-17 | fewer blocks, negotiated schedules, filtering of the worst categories, aggregate reports | agreed rules written down; no message reading; review dates; controls removed as trust grows |
Design the child-facing screen first: every active control listed in plain words, how to ask for a change, and who sees what.

## 4. Consent and legal frame (pointers)
- Children's data rules apply to the product you build: COPPA (US, under 13: verifiable parental consent before collecting personal information), GDPR art. 8 (information-society services: 16, member states may lower to 13), UK Age Appropriate Design Code (high-privacy defaults for children), Algeria Law 18-07 as amended (consent of the legal representative for minors). Details and engineering consequences: `../privacy-compliance/MODULE.md`.
- Interception: covertly intercepting someone else's communications, or recording calls without the consent the local law requires, can be a crime even within a family. Do not ship call recording or message interception.
- Workplace: notice, proportionality and purpose limitation; personal data on personal devices stays out of scope.
- Platform rules are binding too: Apple requires parental approval in Family Sharing for `.child` authorization; the Android Management API forbids monitoring-only solutions; Google Play bans undisclosed monitoring.

## 5. Data minimization table
| Data | Default |
|---|---|
| Screen-time totals, categories blocked, app install requests | keep, aggregate, short retention |
| DNS query logs | hours to days; aggregate for teens |
| Location | live sharing with an indicator; history only if the family chose it, short retention |
| App names and usage per app | system-rendered reports (Apple DeviceActivity report extension) rather than your server |
| Message content, keystrokes, screenshots, audio, camera | never collect |
Encrypt what you keep, restrict parent dashboard access with MFA, and delete on account closure.

## 6. Helping someone check their own device
In scope and important (people in abusive relationships are often the targets):
- iPhone: Safety Check (Settings > Privacy & Security) reviews sharing and access; check Settings > General > VPN & Device Management for unknown profiles or MDM; review Family Sharing location sharing and Find My; update iOS; change Apple Account password and review trusted devices.
- Android: check Settings > Security > Device admin apps, Accessibility services with unknown apps, notification access, "special app access" (usage access, VPN), unknown apps with generic names; run Play Protect; check Google account security and devices.
- Accounts: sign out other sessions, enable two-step verification, change passwords from a device the abuser never had.
- Safety first: removing stalkerware can alert the person who installed it; if the user may be in danger, suggest contacting local domestic-violence support services before removing it, and keep evidence (screenshots of the app list) if they may want to report it.

## 7. Reviewing an existing "parental" codebase
Check for: launcher alias disabled at runtime, accessibility event text sent to a server, notification listener reading `EXTRA_TEXT`, SMS/call-log content provider reads, background `MediaRecorder` with the mic, screen capture uploads, location in a background service without a foreground notification, remote commands that wipe or lock without the device showing it. Each finding is either removed or turned into a visible, consented, minimal feature; most should simply be removed.

## Sources
- Apple, Family Controls (parental authorization in Family Sharing): https://developer.apple.com/documentation/familycontrols (facts)
- Google, Android Management API permissible usage: https://developers.google.com/android/management/permissible-usage (facts)
