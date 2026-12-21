# TLS, tokens, end-to-end encryption and post-quantum migration

> Read when: configuring TLS or mTLS, planning certificate automation for shrinking lifetimes, designing JWT/JWE/PASETO tokens, building or reviewing end-to-end encrypted features, or answering "what should we do about quantum" in 2026. Verified: 2026-12-21.

## 1. TLS configuration
- Profile: Mozilla "intermediate" (TLS 1.2 + 1.3, ECDHE, AEAD ciphers) for public services; "modern" (TLS 1.3 only) for APIs whose clients you control. Generate server configs with Mozilla's SSL configuration generator rather than copying cipher strings.
- Libraries: OpenSSL 3.5 is the LTS line (ML-KEM/ML-DSA/SLH-DSA; default keyshares X25519MLKEM768 + X25519; 3.5.10 on 2026-12-01). OpenSSL 4.0 (2026-04-14, not LTS, supported to 2027-05-14; 4.0.4 on 2026-12-01) adds Encrypted Client Hello (RFC 9849) and removes SSLv3, the SSLv2 ClientHello and ENGINEs: code or images still loading an engine break on upgrade. Go 1.24+ offers X25519MLKEM768 by default and Go 1.26 adds SecP256r1MLKEM768 and SecP384r1MLKEM1024 (opt out via `CurvePreferences` or `GODEBUG=tlssecpmlkem=0`); Go 1.27 removes the `tls10server`, `tlsrsakex`, `tls3des` escape hatches. BoringSSL/AWS-LC and rustls: check your version's defaults. Browsers negotiate X25519MLKEM768 with servers that support it.
- Client side in code: keep verification on (hostname + chain); pin minimum version 1.2; set timeouts. Disabling verification is a `security` probe already: treat it as a vulnerability.
- HSTS (`max-age` >= 1 year, `includeSubDomains` after checking every subdomain has HTTPS), and redirect HTTP to HTTPS at the edge.
- OCSP: Let's Encrypt shut its OCSP responders on 2025-08-06 (CRLs only); Must-Staple certificates are gone there. Remove OCSP stapling as a dependency and any client code that hard-fails without an OCSP response; revocation now means CRLs plus short lifetimes.

## 2. Certificates under shrinking lifetimes
CA/Browser Forum ballot SC-081 (2025-04-11) reduces maximum public TLS certificate validity from 398 days to 47 days between March 2026 and March 2029 (first step 200 days from 2026-03-15), and domain-validation reuse to 10 days. Consequences:
- Every certificate must be renewed automatically (ACME: certbot, Caddy, cert-manager, cloud-managed certs). Manual renewal processes will fail within the next two years.
- Let's Encrypt schedule: opt-in `tlsserver` profile issues 45-day certificates since 2026-05-13; the default `classic` profile drops to 64 days with 10-day authorization reuse on 2027-02-10, and to 45 days with 7-hour reuse on 2028-02-16 (6-day `shortlived` profile is opt-in). A cron that renews every 60 days breaks on 45-day certs: use ACME Renewal Information (ARI) or renew at about two-thirds of the lifetime.
- Monitor expiry from outside (synthetic check alerting at 14 and 7 days) and certificate transparency for unexpected issuance.
- Pinning leaf certificates or intermediates in mobile apps becomes an outage generator: pin public keys you control (SPKI) with backup pins, or do not pin.
- Internal mTLS: private CA (smallstep, Vault PKI, cloud private CA) with hours-to-days certificates and automatic rotation; workload identity (SPIFFE/SPIRE, service mesh) instead of hand-copied certs.

## 3. mTLS checklist
- Server verifies client certs against a dedicated client CA (not the public web PKI); maps identity from SAN URI/DNS, not CN.
- Authorization after authentication: an mTLS identity is a principal; still check what it may do.
- Rotation without downtime: trust bundles carry old and new CA during the overlap.
- Terminating mTLS at a proxy: forward identity to the app in a header the proxy overwrites (never trust a client-supplied identity header).

## 4. Tokens: JWT, JWE, PASETO, opaque
| Need | Choose | Pitfalls to design out |
|---|---|---|
| Browser session | opaque random id in an HttpOnly cookie, server store (`auth-identity`) | JWT-as-session without revocation |
| Service-to-service, third-party verifiers | JWT (JWS) EdDSA or ES256, `kid`, JWKS, `iss`/`aud`/`exp`/`nbf`, TTL minutes | `alg` from header, `none`, HS/RS confusion, `jku`/`x5u` header URLs fetched without allowlist, `kid` used in file paths or SQL |
| Internal, one verifier, symmetric is fine | PASETO v4.local (XChaCha20 + BLAKE2b-MAC) or JWT HS256 with a 256-bit random key | short or human secrets (offline brute force of HS256 is routine) |
| Public verification, simpler than JWT | PASETO v4.public (Ed25519) | |
| Encrypted claims | avoid needing them; if required, JWE with `ECDH-ES` + `A256GCM`, pinned algorithms | JWE `RSA1_5`; putting secrets in JWS payloads (base64, not encrypted) |
| Capability tokens with attenuation | Biscuit, macaroons | complexity; only when delegation is a feature |
RFC 8725 (JWT BCP) is the checklist for JWTs: explicit algorithm verification, validate all claims, use `typ` to prevent cross-JWT confusion (e.g. access token accepted as ID token), and do not trust header parameters that fetch keys.

## 5. End-to-end encryption, the honest version
- E2EE means the server cannot read content; it is a product decision with costs: key backup/recovery UX, multi-device sync, search, moderation, and legal duties.
- Use established protocols and libraries: Signal protocol (libsignal; AGPL-3.0, so licence check for proprietary apps), MLS (RFC 9420) for groups via OpenMLS (MIT) or vendor SDKs; age/libsodium `crypto_box` for simple "encrypt to a recipient's public key" file sharing.
- Identity verification is the hard part: show safety numbers/QR verification, detect key changes, and design what happens when a device is lost.
- Server still sees metadata (who, when, size); minimise and say so in the privacy policy.
- Post-quantum: Signal deployed PQXDH (ML-KEM-based) for initial key agreement in 2023; MLS cipher suites with hybrid KEMs are being specified. For new designs, choose a library that already offers a hybrid handshake.

## 6. Post-quantum migration status (December 2026)
- Standards: FIPS 203 ML-KEM, FIPS 204 ML-DSA, FIPS 205 SLH-DSA published 2024-08; HQC selected in 2025 as a second KEM (under development); FN-DSA (Falcon) under development.
- NIST IR 8547 (final, October 2026): RSA, ECDSA, EdDSA, ECDH and finite-field DH are deprecated after 2030 and disallowed after 2035; US federal high-value and high-impact systems have earlier dates under EO 14412 and OMB M-26-15 (key establishment by 2030-12-31, signatures by 2031-12-31). Hybrid key establishment and dual signatures can be FIPS 140-validated when one input is approved. SHA-1 is disallowed in FIPS modules after 2030. AES needs no PQ transition (AES-128 is PQ category 1).
- Deployed today: hybrid X25519MLKEM768 in TLS (browsers, OpenSSL 3.5, Go 1.24+, major CDNs); ML-KEM/ML-DSA in OpenSSL 3.5, JDK 24 (JEP 496/497), Go `crypto/mlkem` and `crypto/hpke` (1.26), Python `cryptography` 47+ (ML-KEM, ML-DSA, HPKE; OpenSSL 3.5 backend from 48), Node Web Crypto 24.7+ (ML-KEM `encapsulateBits`, ML-DSA; hybrid `MLKEM768-X25519` in 26.10); AWS KMS `ML_DSA_44/65/87` signing keys (RAW up to 4 KB, or `EXTERNAL_MU`) and `ML_KEM_*` keys; age v1.3.0 `-pq` recipients.
- Signatures lag: PQ certificates in the web PKI are not deployed broadly; prioritise key exchange (harvest-now-decrypt-later) over signatures (forgery needs a quantum computer at verification time).

**Migration plan that fits a normal team.**
1. Inventory (CBOM): where RSA/ECDH/ECDSA are used, key lifetimes, data confidentiality lifetimes. CycloneDX 1.6/1.7 has cryptographic asset types; 1.7 added standard algorithm-family and curve lists.
2. Upgrade TLS stacks to versions with hybrid ML-KEM and enable it at the edge and between services; keep X25519 fallback.
3. Long-lived encrypted archives: re-encrypt or wrap DEKs with a hybrid PQ recipient (age `-pq`, or KMS offerings with PQ key wrapping where available); symmetric AES-256 data stays fine.
4. Make algorithms configurable (crypto agility): version prefixes on ciphertext, `alg` fields chosen by server policy, not hard-coded constants.
5. Signatures: plan for ML-DSA or hybrid where verifiers support it (code signing, firmware with long device lifetimes first); track your CA's roadmap.
6. Test handshake sizes and middleboxes; PQ keyshares add about a kilobyte to ClientHello and can trip old appliances.

## 7. Symptom → first three checks
| Symptom | 1 | 2 | 3 |
|---|---|---|---|
| TLS handshake failures after upgrade | client supports only TLS 1.0/1.1 | middlebox and large ClientHello (PQ) | cipher list too narrow for old Android/Java clients |
| `certificate has expired` in production | ACME renewal job failing silently | fixed 60-day renew interval vs shorter certs (no ARI) | renewed cert not reloaded by the server |
| Service fails after OpenSSL 4.0 image update | ENGINE-based HSM/provider config | SSLv3/deprecated EC curves in config | code using removed APIs: move engines to providers |
| Mobile app breaks after cert renewal | leaf/intermediate pinning | backup pins missing | CA change |
| JWT accepted by the wrong API | `aud` not checked | shared signing key across services | `typ` not enforced |
| Tokens valid after logout | stateless JWT with long TTL | no revocation list | refresh tokens not rotated |

## Sources
- OpenSSL 4.0 release: https://openssl-library.org/post/2026-04-14-openssl-40-final-release/ ; release timeline: https://openssl-library.org/news/timeline/
- Go 1.26 release notes: https://go.dev/doc/go1.26
- Let's Encrypt 45-day plan: https://letsencrypt.org/2025/12/02/from-90-to-45 ; OCSP end: https://community.letsencrypt.org/t/ending-ocsp-support-in-2025/229786
- NIST IR 8547 (final, October 2026): https://nvlpubs.nist.gov/nistpubs/ir/2026/NIST.IR.8547.pdf
- AWS KMS post-quantum keys: https://docs.aws.amazon.com/kms/latest/developerguide/pqkeys.html
- Node.js Web Crypto: https://nodejs.org/api/webcrypto.html ; pyca/cryptography changelog: https://cryptography.io/en/latest/changelog/
- CA/B Forum SC-081: https://cabforum.org/2025/04/11/ballot-sc081v3-introduce-schedule-of-reducing-validity-and-data-reuse-periods/
