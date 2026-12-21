# Sign-in, session storage and device trust
> Read when: login, OAuth, passkeys, biometric unlock, token storage, "users must sign in again on a new phone", Restore Credentials (Play April 2027 rule), SMS OTP, Play Integrity, App Attest, API abuse from modified apps or bots. Verified 2026-12-21 on developer.android.com (Restore Credentials, Play Integrity, Android 17 changes), developer.apple.com (App Attest) and docs.expo.dev (SecureStore).

`MODULE.md` rule 5 says "tokens in Keychain/Keystore". This file is what experts decide beyond that: which storage class, what survives uninstall and device change, and how the server tells a real app from a script. Generic auth design (sessions, OAuth flows, MFA) belongs to domain `auth-identity`; this file is the mobile-specific half.

## 1. Where the session lives, and what survives what
| Event | iOS Keychain | Android Keystore-backed storage | Plain storage (AsyncStorage, SharedPreferences, MMKV) |
|---|---|---|---|
| App update | kept | kept | kept |
| Uninstall + reinstall | **often kept** (not guaranteed) | deleted | deleted |
| Restore to a new device | only `...ThisDeviceOnly` classes stay behind | Keystore keys never move; encrypted blobs restored by backup become undecryptable | moved by backup |
| Biometric enrollment change | items with `requireAuthentication` become unreadable | same (key invalidated) | n/a |

Decisions that follow:
- **Reinstall on iOS:** on first launch (a flag in plain storage, which reinstall clears), wipe Keychain items before reading them, or a deleted-and-reinstalled app logs straight into the previous account.
- **Android backup:** exclude encrypted secure-storage prefs from Auto Backup, otherwise a restored device crashes or loops on undecryptable values. expo-secure-store does this automatically unless you ship your own backup rules; then exclude its `sharedpref` path and set `configureAndroidBackup: false`.
- **Accessibility class (iOS):** default `WHEN_UNLOCKED`. A background fetch or a notification extension that needs the token while locked needs `AFTER_FIRST_UNLOCK`. Never `ALWAYS` (deprecated). Use `...THIS_DEVICE_ONLY` for keys that must not leave the device (refresh tokens bound to a device key).
- **Biometric gate:** store the refresh token with `requireAuthentication: true` only if the product accepts "add a fingerprint = sign in again"; a read then returns `null`, so treat `null` as "re-authenticate", not as a crash.
- **Size:** keep one refresh token in secure storage (some older iOS releases rejected values above about 2 KB); encrypt larger blobs with a key held in secure storage.

## 2. Session restore on a new Android device (Play rule from April 2027)
Every app with sign-in, optional or mandatory, must restore sign-in automatically on a new device (games exempt for now; missing it can cost publishing capability and visibility). The tool is Credential Manager's **Restore Credentials**:
- Create a restore key after sign-in with `CreateRestoreCredentialRequest` (`createCredential`); on the new device `getCredential` returns it and your server exchanges it for a fresh session.
- Requirements: Android 9 (API 28)+, Google Play services 242200000+, phones/foldables/tablets only (no restore across form factors).
- `isCloudBackupEnabled = true` (default) needs E2EE backup (backup account, encrypted backup, screen lock); otherwise `createCredential` throws `E2eeUnavailableException`: retry with `isCloudBackupEnabled = false` (device-to-device transfer only).
- Clear the restore key when the user signs out of that account or switches to an enterprise-only session; on a lost device, deactivate the credential id on the server.
- The restore key is a credential: the server must bind it to the account, rotate the session it issues, and log the restore as a new-device event.

## 3. Login UX that passes review and resists phishing
| Need | Do | Avoid |
|---|---|---|
| OAuth / social login | system browser sheet: `ASWebAuthenticationSession` (iOS), Custom Tabs (Android), `expo-auth-session`/AppAuth, PKCE | embedded WebView login (Google blocks it; credentials visible to the app) |
| Passwordless | passkeys: Credential Manager (Android), `ASAuthorizationPlatformPublicKeyCredentialProvider` (iOS) with the `webcredentials:` associated domain | home-made biometric "login" that only unlocks a stored password |
| SMS OTP | SMS Retriever or SMS User Consent API (Android), `textContentType = .oneTimeCode` (iOS) | reading the SMS inbox: apps targeting Android 17 do not get standard OTP SMS for 3 hours |
| Third-party login on iOS | an equivalent privacy-focused option (Apple 4.8) | Google-only login on iOS |
| Account deletion | in-app path that deletes or starts deleting server data (Apple 5.1.1(v)) | "email us to delete" |

## 4. Proving the request comes from your real app
Client-side root/jailbreak checks are speed bumps: a modified app returns whatever it likes. Attestation is verified on **your server**.

**Android: Play Integrity API**
- Standard requests: a few hundred ms after a warm-up, Google mitigates replay; bind the action with `requestHash` (hash of the request fields). Use for most protected actions.
- Classic requests: a few seconds, your server checks a `nonce`; only for rare, high-value actions; never cache.
- Default quota: 10,000 requests per day across all installs (request more before launch, not during an incident).
- Baseline server checks: request details (hash or nonce) match, `appRecognitionVerdict = PLAY_RECOGNIZED`, `appLicensingVerdict = LICENSED`. Device labels are tiered (`MEETS_BASIC_INTEGRITY` < `MEETS_DEVICE_INTEGRITY` < `MEETS_STRONG_INTEGRITY`); fewer devices reach the top tier, so requiring STRONG locks out real users on cheap phones.
- Respond in grades (allow, allow with limits, step-up such as CAPTCHA, deny), never a single hard block; opt-in signals (app access risk, recent device activity) feed the same score.
- Hash or encrypt any user data you put in `requestHash`/`nonce`: Google and the app see it in clear.

**iOS: App Attest (`DCAppAttestService`)**
- Check `isSupported`; when false (simulator, unsupported extension types: only action, extensible SSO and watchOS extensions are supported) skip attestation and tell the server not to require it for that install.
- One key per user account per device (`generateKey`), persist the key id yourself (it cannot be retrieved later). Never share a key across users on a device.
- Attest once with a server challenge of at least 16 bytes (`attestKey(_:clientDataHash:)` with the SHA-256 of it); retry later with the same key only on `serverUnavailable`, otherwise discard the key.
- Then sign sensitive requests with `generateAssertion` over a hash of challenge + request; the server checks signature and an increasing counter.
- Keys survive updates but not reinstall, device migration or restore from backup: generate a new key only then, and treat bursts of new keys per account as fraud signal.
- Apps with millions of daily users must ramp attestation gradually (Apple publishes a ramp-up guide).

**Both:** attestation proves "genuine app on a genuine device", not "honest user". Keep server-side rate limits, per-account limits and business checks; never ship a third-party API key in the app on the theory that attestation protects it.

## 5. Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| Reinstalled iOS app is already logged in (or in the wrong account) | no first-launch Keychain wipe | shared access group with another app | server session never revoked on logout |
| Crash or login loop after Android restore | encrypted prefs restored by Auto Backup | custom backup rules dropped the SecureStore exclusion | Keystore key missing, value not treated as absent |
| Users signed out after adding a fingerprint | `requireAuthentication` on the refresh token | `null` read treated as an error | no re-auth path |
| New Android phone forces sign-in | no Restore Credentials key created | `E2eeUnavailableException` not retried without cloud backup | server rejects the restore key |
| OTP autofill stopped on Android 17 devices | inbox read via `SMS_RECEIVED_ACTION` | message not in SMS Retriever format (app hash) | User Consent API not wired |
| Integrity calls failing at peak | 10,000/day quota | classic requests used per action | no warm-up for standard requests |
| App Attest blocks some iPhones | `isSupported` false not handled | wrong `appattest-environment` (development vs production) | key id lost after reinstall, no re-attest |

## Sources
- Restore Credentials: https://developer.android.com/identity/sign-in/restore-credentials
- Play Integrity overview: https://developer.android.com/google/play/integrity/overview
- Android 17 behavior changes (SMS OTP, Certificate Transparency): https://developer.android.com/about/versions/17/behavior-changes-17
- Apple, Establishing your app's integrity: https://developer.apple.com/documentation/devicecheck/establishing-your-app-s-integrity
- Expo SecureStore: https://docs.expo.dev/versions/latest/sdk/securestore/
- Android Developers Blog, secure onboarding (2026-08): https://android-developers.googleblog.com/2026/08/app-quality-memory-optimization-secure-onboarding.html
