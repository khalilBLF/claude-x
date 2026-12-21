# Store release, signing and rollout

> Read when: first upload to Google Play or the App Store, signing keys or keystores, versionCode/buildNumber errors, TestFlight or closed testing, staged or phased rollout, a rejected review, a bad release in production, distributing an APK outside Play, Android developer verification. Verified: 2026-12-19.

`MODULE.md` covers building the app; this file covers getting a binary to users and recovering when a release goes wrong. Store rules change several times a year: re-check the linked help pages before promising dates to the owner.

## 1. Timeline for a first release (plan this before coding the last feature)
| Step | Android (Google Play) | iOS (App Store) |
|---|---|---|
| Account | Play Console account; organisation accounts need a D-U-N-S number | Apple Developer Program membership |
| New personal account rule | Personal accounts created after 2023-11-13 must run a closed test with at least 12 testers opted in for 14 consecutive days, then "Apply for production" (review usually about a week) | none comparable; TestFlight external testing needs a short beta review |
| Signing | Play App Signing: Google holds the app signing key; you sign uploads with an upload key | Distribution certificate + provisioning profile (EAS can manage both) |
| Listing | Data safety form, content rating, target audience, privacy policy URL | App Privacy labels, privacy policy URL, age rating, screenshots per device size |
| Review | hours to days | usually within a few days; rejections come with a guideline number |

Owner-facing consequence: a solo Android developer with a new personal account needs at least three weeks between "app works" and "public on Play". Recruit the 12 testers early (family, a community group) and keep them opted in.

## 2. Versioning rules that block uploads
- Android `versionCode`: integer, must increase for every upload to Play, max 2100000000. `versionName` is free text for humans.
- iOS `CFBundleVersion` (build number) must be unique and increasing within a `CFBundleShortVersionString` (marketing version).
- Expo/EAS: set `"cli": { "appVersionSource": "remote" }` and `"autoIncrement": true` on the production profile so EAS owns the counters; never hand-edit them in two places.
- Flutter: `version: 1.4.0+42` in `pubspec.yaml` = versionName `1.4.0`, build number `42`.
- OTA updates do not change these; native changes always need a new store build (`MODULE.md` rule 7).

## 3. Keys: the irreversible part
- Android upload key: losing it is recoverable (request an upload key reset in Play Console) only because Play App Signing holds the real app signing key. Never opt out of Play App Signing for a new app.
- Apps distributed outside Play (direct APK, other stores) are signed with your own key: losing it means users must uninstall to update. Back it up encrypted in two places, with the passwords in a password manager.
- Keystores, `.p12`, `.p8` (APNs/App Store Connect API) and `google-services.json`/service-account JSON never go in git. Store them in EAS credentials or CI secrets.
- App Links: `assetlinks.json` must list the SHA-256 of the Play app signing key (Play Console -> App integrity), not only the upload key.
- Register an App Store Connect API key for CI (`eas submit`, fastlane) instead of an Apple ID password with 2FA prompts.

## 4. Testing tracks
| Need | Android | iOS |
|---|---|---|
| Team builds without review | Internal testing (up to 100 testers, available in minutes) | TestFlight internal testers (members of your team) |
| Wider beta | Closed testing (email lists or Google Groups); this is the track the 12-tester rule counts | TestFlight external testers (needs beta review) |
| Public beta | Open testing | TestFlight public link |
| Pre-launch checks | Pre-launch report (automatic device runs on upload) | Xcode Organizer crash and energy reports after release |

## 5. Rollout and rollback
- Google Play staged rollout: choose a percentage (for example 5 % -> 20 % -> 50 % -> 100 %); you can halt a rollout. A halted release stops new installs of that version but does not downgrade users who already have it: ship a fixed build with a higher versionCode.
- App Store phased release: 7 days at 1 %, 2 %, 5 %, 10 %, 20 %, 50 %, 100 % of users with automatic updates; pause for up to 30 days in total; manual downloads get the new version anyway. There is no rollback: prepare the fix build and request an expedited review if users are blocked.
- OTA (EAS Update): roll out to a percentage of a channel and roll back by republishing the previous update; only for JS/asset changes on a matching runtimeVersion.
- Watch during rollout: crash-free users/sessions (Crashlytics, Sentry, Play Android vitals with its bad-behavior thresholds), ANR rate, login and payment success rates. Decide the halt threshold before you start, not after.

## 6. Review rejections that recur
| Rejection / warning | Cause | Fix |
|---|---|---|
| Apple 5.1.1(v) account deletion | app lets users create an account but not delete it in-app | in-app deletion flow that deletes server data (or starts it) |
| Apple 4.8 login services | third-party social login without an equivalent privacy-focused option | add Sign in with Apple or another compliant option; check the current guideline text |
| Apple 2.1 app completeness | crash or broken flow on review device, demo account missing | test the release build on a real device; give review credentials and notes |
| Apple ITMS-91053 | required-reason API used without a privacy manifest entry | `PrivacyInfo.xcprivacy` reasons; update SDKs that ship their own manifest |
| Play Data safety mismatch | SDK collects data the form does not declare | audit SDKs (analytics, ads, crash) and update the form |
| Play permissions policy | SMS/call log, all-files access, background location without core-use justification | remove the permission or file the declaration with a video |
| Play target API | targetSdk below the current requirement | raise targetSdk and handle behavior changes (`MODULE.md` Old -> new) |

## 7. Distributing outside Google Play (Android developer verification)
- From 2026-09-30, devices in Brazil, Indonesia, Singapore and Thailand require apps installed through participating stores (Google Play, Samsung Galaxy Store, OPPO, HONOR and others) to come from a registered, verified developer; Google plans global coverage on certified devices in 2027.
- Play developers: check the Play Console home page; most apps were registered automatically, unregistered ones risk removal.
- Direct APK or other-store distribution: register the developer and package names in the Android Developer Console. Unregistered apps can still be installed with adb or an advanced install flow, which most users will not complete.
- Students and hobbyists: limited distribution accounts allow sharing with up to 20 devices without ID or fee.
- For Algerian users installing APKs directly: plan registration now so the 2027 global rollout does not block updates.

## 8. Release checklist (copy into the PR)
- [ ] versionCode / build number increased by the pipeline, not by hand
- [ ] Release build tested on a real low-end Android device and an iPhone (or EAS internal distribution build)
- [ ] Crash reporting and symbol upload (dSYM, R8 mapping file) configured for this build
- [ ] Store listing, Data safety / privacy labels updated for new SDKs or permissions
- [ ] Review notes and demo account provided if login is required
- [ ] Rollout plan: start percentage, halt threshold, owner on watch
- [ ] Keys and credentials only in EAS/CI secrets; backups verified

## Sources
- Play Console Help, testing requirements for new personal developer accounts: https://support.google.com/googleplay/android-developer/answer/14151465?hl=en
- App Store Connect Help, release a version update in phases: https://developer.apple.com/help/app-store-connect/update-your-app/release-a-version-update-in-phases
- Android Developers Blog, Android developer verification (2026-06): https://android-developers.googleblog.com/2026/06/android-developer-verification.html
