# Passkeys and multi-factor authentication

> Read when: adding passkeys/WebAuthn (automatic upgrade via conditional create, Signal API, related origins, `getClientCapabilities`), TOTP, recovery codes or step-up authentication, or aligning password and MFA rules with NIST SP 800-63B-4.

## NIST SP 800-63B-4 numbers (final 2025-07-31; facts only, verified 2026-12-18)
| Topic | Requirement |
|---|---|
| Password length | At least 15 characters when the password is the only factor; at least 8 when it is part of MFA; accept at least 64 |
| Composition rules | Not allowed (no "one digit, one symbol" rules) |
| Periodic change | Not allowed; force a change only on evidence of compromise |
| Blocklist | Check new passwords against breached/common/context-specific lists |
| Characters | Accept all printing ASCII, space and Unicode; apply the Unicode normalisation the standard specifies before hashing |
| Failed attempts | Limit consecutive failures to at most 100 per account |
| OTP | Shared secret at least 112 bits; codes at least 6 digits |
| Out-of-band via SMS/phone | Restricted (allowed with risk acceptance and alternatives offered) |
| Email | Not an allowed out-of-band authenticator |
| Syncable authenticators | Allowed (synced passkeys) with conditions on the sync provider |

Password hashing parameters and storage are in `../security/MODULE.md`.

## Passkey concepts
- A passkey is a WebAuthn discoverable credential. Synced passkeys (iCloud Keychain, Google Password Manager, password managers) are backed up; device-bound keys (security keys) are not. `credentialBackedUp` in the verification result tells you which.
- RP ID: the registrable domain the credential is scoped to (`example.com` works for `app.example.com` and `login.example.com`). It cannot be changed later without re-registering users, so choose the top domain you control.
- Origin: every origin that runs the ceremony must be allowed by the server (`expectedOrigin` list). Android apps and iOS apps need Digital Asset Links / associated domains set up for the RP ID.
- User verification (biometric/PIN): require it (`userVerification: 'required'`) when a passkey is the only factor.
- Attestation: `'none'` for consumer apps; request and verify attestation only when policy demands specific authenticator models.
- Conditional UI (passkey autofill): the login field gets `autocomplete="username webauthn"` and the page starts an authentication ceremony with browser autofill on load.

## SimpleWebAuthn (TypeScript) flow (v14.x; Node 22+; facts verified 2026-12-18)
Server (`@simplewebauthn/server`):
```ts
import { generateRegistrationOptions, verifyRegistrationResponse,
  generateAuthenticationOptions, verifyAuthenticationResponse } from '@simplewebauthn/server';
const rpID = 'example.com', origin = ['https://example.com', 'https://app.example.com'];

// 1. registration options (user is signed in)
const opts = await generateRegistrationOptions({
  rpName: 'Example', rpID, userName: user.email, attestationType: 'none',
  excludeCredentials: user.passkeys.map(p => ({ id: p.id, transports: p.transports })),
  authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
});
await saveChallenge(session.id, opts.challenge);          // one per ceremony, short TTL

// 2. verify registration
const { verified, registrationInfo } = await verifyRegistrationResponse({
  response: body, expectedChallenge: await takeChallenge(session.id), expectedOrigin: origin, expectedRPID: rpID,
});
if (verified) await savePasskey(user.id, registrationInfo!.credential, registrationInfo!.credentialBackedUp);

// 3. authentication
const authOpts = await generateAuthenticationOptions({ rpID }); // empty allowCredentials = discoverable login
// 4. verify: look up the credential by body.id, then
const res = await verifyAuthenticationResponse({ response: body, expectedChallenge, expectedOrigin: origin,
  expectedRPID: rpID, credential: { id: cred.id, publicKey: cred.publicKey, counter: cred.counter, transports: cred.transports } });
if (res.verified) await updateCounter(cred.id, res.authenticationInfo.newCounter);
```
Browser (`@simplewebauthn/browser`): `startRegistration({ optionsJSON })` and `startAuthentication({ optionsJSON, useBrowserAutofill: true })` for conditional UI. Store public keys as bytes, credential ids as base64url, and transports as given.

Rules: challenges are single-use and bound to the session; delete them after verification whether it passed or failed. A counter that goes backwards on a non-synced credential can mean a cloned key: flag it (synced passkeys often report 0).

## ASP.NET Core Identity (.NET 10; facts verified 2026-12-18)
- Built-in passkey support through `SignInManager`: `MakePasskeyCreationOptionsAsync`, `PerformPasskeyAttestationAsync`, `MakePasskeyRequestOptionsAsync`, `PasskeySignInAsync`.
- Configure with `IdentityPasskeyOptions` (`ServerDomain` for the RP ID, challenge size defaults to 32 bytes, timeout 5 minutes).
- Attestation statements are not validated by default; the Blazor Web App template ships the UI; passkeys act as a primary factor (they do not count as the second factor on top of a password in that implementation).

## Other stacks
- django-allauth 65.x ships MFA with TOTP, recovery codes and WebAuthn (passkey login and signup are settings); latest seen 65.23.2 on 2026-12-17.
- Better Auth: `@better-auth/passkey` plugin (server) and `@better-auth/passkey/client`; options `rpID`, `rpName`, `origin`.
- Devise (5.x): no built-in passkeys or TOTP; add maintained gems for WebAuthn and TOTP and confirm each one supports the installed Devise version.

## 2025-2026 client APIs that change the rollout (verified 2026-12-21)
| API | What it does | Support and traps |
|---|---|---|
| `PublicKeyCredential.getClientCapabilities()` | One call returns `conditionalCreate`, `conditionalGet`, `hybridTransport`, `passkeyPlatformAuthenticator`, `relatedOrigins`, `signal*` flags | Chrome/Edge 133, Firefox 135, Safari 17.4. `undefined` means unknown, not false. A `true` is the browser's view; the passkey provider can still refuse |
| Conditional create: `navigator.credentials.create({ mediation: 'conditional', ... })` | Right after a successful password sign-in, the password manager silently creates a passkey ("automatic upgrade") | iCloud Keychain (Safari, all iOS browsers), Google Password Manager (Chrome desktop and Android); third-party providers on iOS 18+/Android 14+ if they implement it. Abort any running conditional `get()` first. Silently ignore `InvalidStateError`, `NotAllowedError`, `AbortError`. The response has UP and UV false: your verifier must accept that for this ceremony only (check your library's option), and the user must already be signed in. Not triggered after magic-link, SMS or federated sign-in |
| Signal API: `signalUnknownCredential({rpId, credentialId})` | Login failed because the server no longer has that credential id: the provider should remove the stale passkey | Chrome/Edge 132; Firefox no. Feature-detect each method. Call only for the id that failed (does not reveal the user's other passkeys) |
| `signalAllAcceptedCredentials({rpId, userId, allAcceptedCredentialIds})` | After a passkey is deleted and on every sign-in: ids missing from the list are hidden (restorable), listed hidden ones come back | An empty or partial list hides valid passkeys and breaks sign-in: send the complete list from the server |
| `signalCurrentUserDetails({rpId, userId, name, displayName})` | Username or display name changed (also safe on every sign-in) | Google Password Manager keeps edits the user made in the manager |
| Related Origin Requests | Use one RP ID across several domains you own (`example.com`, `example.de`, `example-rewards.com`) | Serve `https://<rpID>/.well-known/webauthn` as `application/json`: `{"origins": [...]}`. Chrome counts distinct eTLD+1 labels and ignores beyond 5. Chrome and Safari yes, Firefox still considering (Jan 2026): without support, a mismatched RP ID throws `SecurityError`. Apps still need Digital Asset Links / associated domains |

Expert sequence for a consumer app: password login -> conditional create (no prompt) -> passkey-first login with conditional get (autofill) -> signal APIs keep provider lists in sync with your DB -> offer password removal once two passkeys or passkey + recovery codes exist.

## TOTP
- Secret: at least 160 bits from a CSPRNG (NIST minimum 112), stored encrypted at rest, shown once as an `otpauth://` QR plus text.
- Accept the current step and at most one step either side; remember the last accepted step per user and reject reuse.
- Confirm enrolment by asking for one valid code before enabling.
- Rate-limit verification (counts toward the 100-failure cap) and alert the user on repeated failures.

## Recovery
- Generate 8-12 recovery codes at MFA enrolment, show once, store hashed, single-use, regenerate on demand (which invalidates old ones).
- Account recovery must not be weaker than the factors it bypasses: email-only recovery for an account protected by a passkey makes the passkey decorative. Options: second passkey, recovery codes, support-verified identity with a delay and notifications.
- Notify the user by email on every factor added or removed and on recovery use.

## Step-up and session rules
- Record `amr`/`acr` (how the session was authenticated) and `auth_time` on the session.
- Sensitive actions check `auth_time` freshness and factor type; if stale, run a new WebAuthn assertion or TOTP check before continuing.
- Removing the last factor or changing the primary email requires a fresh strong authentication.

## Rollout plan for passkeys
1. Add passkeys for signed-in users: conditional create right after password login where `conditionalCreate` is true, otherwise an explicit prompt.
2. Offer passkey-first login with conditional UI; keep password as fallback.
3. Track adoption and failure rates per platform; fix RP ID/origin issues before pushing harder; wire the Signal API into passkey deletion and login.
4. Optionally let users remove their password once they have two passkeys or a passkey plus recovery codes.

## Tests
| Test | Expectation |
|---|---|
| Replay a registration response | Rejected (challenge consumed) |
| Assertion from a different origin | Rejected |
| Assertion for credential of another user | Rejected; no info leaked |
| TOTP code reused within window | Rejected |
| 101st failed attempt | Locked or throttled per policy |
| Recovery code used twice | Second use rejected |

Sources: https://web.dev/articles/webauthn-client-capabilities , https://developer.chrome.com/docs/identity/webauthn-conditional-create , https://developer.chrome.com/docs/identity/webauthn-signal-api , https://web.dev/articles/webauthn-related-origin-requests , https://pages.nist.gov/800-63-4/sp800-63b/authenticators , https://csrc.nist.gov/pubs/sp/800/63/b/4/final , https://simplewebauthn.dev/docs/packages/server , https://simplewebauthn.dev/docs/packages/browser , https://github.com/MasterKale/SimpleWebAuthn/releases , https://learn.microsoft.com/en-us/aspnet/core/security/authentication/passkeys , https://docs.allauth.org/en/dev/release-notes/2025.html
