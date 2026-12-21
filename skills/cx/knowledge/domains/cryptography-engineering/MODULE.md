# Cryptography engineering

> Load when: choosing or reviewing encryption, signatures, MACs, key derivation or password hashing parameters; `crypto.createCipheriv`, Web Crypto `subtle`, Python `cryptography`, PyCryptodome, libsodium/`sodium-native`/PyNaCl, Tink, `age`, Go `crypto/*`, Java JCA (`Cipher.getInstance`), BouncyCastle; KMS/HSM/Vault Transit, envelope encryption, key rotation, crypto-shredding; TLS configuration and certificates; JWT/JWE/PASETO design; end-to-end encryption; post-quantum migration (ML-KEM, ML-DSA). Skip when: login flows and sessions (`auth-identity`), generic web hardening (`security` has the one-line defaults), certificate automation on a server (`linux-servers-networking`). Pairs with: `security`, `auth-identity`, `privacy-compliance`, `supply-chain-security` (signing). Verified: 2026-12-21.

## Inspect first
1. Inventory every crypto call: `grep -rnE "createCipher|createCipheriv|subtle\.(encrypt|decrypt|sign|importKey)|Cipher\.getInstance|AESGCM|Fernet|MODE_|nacl|sodium|tink|pbkdf2|scrypt|argon2|bcrypt|jwt\.|jose|KMS|kms\." src`. List algorithm, mode, key source, nonce source, where ciphertext lives.
2. Key lifecycle: where keys are generated, stored (env, file, KMS, HSM), who can read them, how they rotate, whether ciphertext records the key version.
3. Data classes: what is encrypted at rest at the application level vs only by the disk/database; what must be searchable or sortable (that drives deterministic schemes, blind indexes, or not encrypting).
4. Protocol surfaces: TLS termination points and versions, internal service traffic (mTLS?), webhooks/tokens signed with what.
5. Compliance needs: FIPS 140-3 validated modules required? data residency of keys? retention and erasure (crypto-shredding)?
6. Long-lived secrets that must stay confidential past ~2035 (health, government, identity): candidates for post-quantum key exchange now ("harvest now, decrypt later").

## Defaults
| Need | Default | Avoid |
|---|---|---|
| Encrypt data in an app | AEAD from a high-level library: Tink AEAD keysets, libsodium `crypto_aead_xchacha20poly1305_ietf` / `secretstream` for files, Python `cryptography` `AESGCM`/`ChaCha20Poly1305`, Web Crypto AES-GCM | raw block modes (ECB, CBC without MAC), hand-built "encrypt-then-hash" |
| Nonce strategy | XChaCha20-Poly1305 (192-bit nonce, random is safe) or AES-GCM with random 96-bit nonces and at most 2^32 messages per key; AES-GCM-SIV (RFC 8452) when nonce reuse is a real risk | counters reset on restart, fixed IVs |
| Files / streams | `age` (X25519 recipients; `age-keygen -pq` hybrid post-quantum recipients since v1.3.0), libsodium `secretstream` | encrypting a whole file in memory with one GCM call |
| Keys at rest | envelope encryption: random DEK per record/tenant/file, wrapped by a KEK held in KMS/HSM/Vault Transit; store `key_id`/version with the ciphertext | one static key in an env var for all data, forever |
| Encrypt to a public key | HPKE (RFC 9180: Go 1.26 `crypto/hpke`, `cryptography` 47+, Tink), or libsodium `crypto_box_seal` / `age` | RSA PKCS#1 v1.5, hand-built ECDH + AES |
| Signatures | Ed25519 (fast, deterministic); ECDSA P-256 where FIPS or ecosystem requires it; RSA-PSS 3072 for legacy | RSA PKCS#1 v1.5 encryption, RSA < 2048, DSA |
| MAC / webhook signing | HMAC-SHA256 with 32-byte random key, constant-time compare | MD5/SHA-1 based MACs in new designs, plain hash of secret||data |
| Key derivation | HKDF-SHA256 with distinct `info` per purpose; never reuse one key for two algorithms | slicing one key into parts by hand |
| Password hashing | argon2id with OWASP parameters (table in `security`); tune to your login concurrency (`kdf-and-passwords` section in `primitives-and-libraries.md`) | fast hashes, homemade peppers in code |
| Random | OS CSPRNG (`crypto.randomBytes`, `crypto.getRandomValues`, `secrets`, `crypto/rand`); tokens >= 128 bits | `Math.random`, UUIDv7/v1 as secrets |
| TLS | TLS 1.3 + 1.2 (Mozilla "intermediate"), ECDHE only, OpenSSL 3.5+ / Go / BoringSSL with hybrid `X25519MLKEM768` enabled | TLS 1.0/1.1, static RSA key exchange, custom cipher lists copied from old blogs |
| Tokens | opaque random tokens + server lookup; if self-contained: PASETO v4 or JWT with one pinned asymmetric alg (EdDSA/ES256), short TTL | `alg` from the header, `none`, HS256 with a guessable secret, secrets in JWT payloads |
| E2EE messaging | MLS (RFC 9420; OpenMLS, MIT) for groups, Signal protocol via libsignal (AGPL-3.0: licence check) | inventing a ratchet |
| PQC | hybrid key exchange now where the stack supports it (X25519MLKEM768 in TLS; age `-pq`); ML-DSA signatures only where verifiers already support them | pure-PQ replacement of classical, or waiting for 2035 |

## Rules
1. Use AEAD and treat decryption failure as tampering: return one generic error, log it, never return partial plaintext.
2. A nonce/IV is never reused with the same key; generate it from the CSPRNG per message (or use a misuse-resistant mode), and store it next to the ciphertext.
3. Bind context as associated data (AAD): record id, tenant id, column name, key version; a ciphertext copied to another row then fails to decrypt.
4. Keys never live in source code, images, or client bundles; application code gets a KMS handle or a wrapped DEK, not the KEK.
5. Every ciphertext carries a version/key id prefix (`v2:<key_id>:<nonce>:<ct>`), so rotation and algorithm migration are possible without guessing.
6. Separate keys by purpose and by tenant where breach scope matters; derive sub-keys with HKDF `info` labels instead of reusing one key.
7. Compare MACs, tokens and hashes with constant-time functions (`crypto.timingSafeEqual`, `hmac.compare_digest`, `subtle.ConstantTimeCompare`).
8. Never design a protocol: use TLS, Noise, MLS, Signal, age, PASETO, or a library's high-level box/AEAD API; if a design needs a whiteboard of arrows, get a cryptographer to review it.
9. Pin algorithms on verify: JWT `algorithms: ['EdDSA']`, cosign/attestation identity, TLS minimum version; reject everything else.
10. Plan rotation before launch: KEK rotation (rewrap DEKs), DEK rotation on access-pattern change, signing key rollover with overlapping verification (JWKS with two keys).
11. Erasure by key deletion (crypto-shredding) only works if no plaintext copies exist (logs, search indexes, backups taken before encryption) and the key is truly destroyed in KMS (scheduled deletion window).
12. Record which algorithms protect what (a CBOM: CycloneDX 1.6/1.7 cryptographic assets) so post-quantum and deprecation migrations are a query, not an archaeology project.

**Expert moves.** (a) Budget nonces: random 96-bit GCM nonces are safe to about 2^32 messages per key; high-volume systems rotate DEKs or switch to XChaCha20. (b) Put the key version in the AAD as well as the header, so downgrade-by-header-swap fails. (c) For searchable encrypted fields, store an HMAC "blind index" with a separate key (exact-match only), accept the leakage consciously, and never use deterministic encryption of low-entropy fields (phone numbers, birthdays are brute-forceable). (d) Size Argon2 by concurrency: memory x peak simultaneous logins must fit in RAM; put hashing behind a semaphore and rate limits. (e) Use KMS for wrap/unwrap, not for bulk data: one KMS call per object read becomes your latency floor and bill; cache unwrapped DEKs briefly in memory. (f) Turn on hybrid PQ key exchange in TLS where the library has it (OpenSSL 3.5 defaults offer X25519MLKEM768 + X25519 keyshares); watch for middleboxes choking on larger ClientHellos. (g) Treat a JWT as a signed cookie, not a session store: keep it short-lived and keep revocation server-side. (h) When FIPS is required, the validated module matters more than the algorithm name; Argon2 is not FIPS-approved, so PBKDF2-HMAC-SHA256 600,000 iterations is the fallback there. (i) GCM and ChaCha20-Poly1305 are not key-committing: with several candidate keys or password-derived keys, add a key commitment. (j) Certificates: Let's Encrypt's default drops to 64 days on 2027-02-10 and 45 days on 2028-02-16; renew via ARI, never a fixed 60-day cron.

## Patterns
**Node: AES-256-GCM with version, key id and AAD.**
```ts
import { randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';
export function seal(key: Buffer, keyId: string, plaintext: Buffer, aad: string) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  c.setAAD(Buffer.from(`v1|${keyId}|${aad}`));
  const ct = Buffer.concat([c.update(plaintext), c.final()]);
  return ['v1', keyId, iv.toString('base64url'), Buffer.concat([ct, c.getAuthTag()]).toString('base64url')].join(':');
}
export function open(getKey: (id: string) => Buffer, sealed: string, aad: string) {
  const [v, keyId, ivB, blob] = sealed.split(':');
  if (v !== 'v1') throw new Error('unsupported');
  const buf = Buffer.from(blob, 'base64url');
  const d = createDecipheriv('aes-256-gcm', getKey(keyId), Buffer.from(ivB, 'base64url'), { authTagLength: 16 });
  d.setAAD(Buffer.from(`v1|${keyId}|${aad}`));
  d.setAuthTag(buf.subarray(buf.length - 16));
  return Buffer.concat([d.update(buf.subarray(0, buf.length - 16)), d.final()]); // throws on tamper
}
```
**Python: AEAD and envelope with KMS (shape).**
```python
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
import os
dek = AESGCM.generate_key(bit_length=256)
nonce = os.urandom(12)
ct = AESGCM(dek).encrypt(nonce, plaintext, b"v1|invoice|" + invoice_id.encode())
wrapped = kms.encrypt(KeyId=KEK_ARN, Plaintext=dek, EncryptionContext={"tenant": tenant_id})["CiphertextBlob"]
store(record_id, version="v1", wrapped_dek=wrapped, nonce=nonce, ct=ct)   # plaintext DEK never stored
```
**JWT verification, pinned.** `jwtVerify(token, jwks, { algorithms: ['EdDSA'], issuer, audience })` (jose); Python `jwt.decode(t, key, algorithms=["EdDSA"], audience=..., issuer=...)`. Never pass the header's `alg` back in.

**TLS server (Node).** `tls.createServer({ minVersion: 'TLSv1.2', ... })`; Go `&tls.Config{MinVersion: tls.VersionTLS12}` (Go 1.24+ offers X25519MLKEM768 by default); nginx via Mozilla's generator, "intermediate" profile.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Identical plaintexts give identical ciphertext blocks | ECB (Java `Cipher.getInstance("AES")` defaults to ECB) | AEAD (`AES/GCM/NoPadding` with random IV) |
| Attacker flips bits / padding oracle errors | CBC without MAC, distinct padding errors | AEAD; one generic decrypt error |
| GCM ciphertexts leak XOR of plaintexts, auth forgeable | nonce reuse (fixed IV, counter reset) | random nonce per message, rotate keys, or XChaCha20 / GCM-SIV |
| `createCipher is not a function` after Node upgrade | removed API (no IV, MD5-based key derivation) | `createCipheriv` with a real 32-byte key and random IV |
| Old data unreadable after key rotation | no key id stored with ciphertext | version + key id prefix; keep old keys decrypt-only |
| JWTs forged offline | HS256 with a short or default secret | 32+ random bytes, or asymmetric EdDSA/ES256 |
| Tokens accepted with `alg: none` or RS/HS confusion | algorithm taken from header | pin algorithms per key |
| TLS handshakes fail after enabling PQ | middlebox or old client chokes on large ClientHello | keep X25519 fallback keyshare, test from client networks |
| Certs expire although renewal "always worked" | fixed 60-day renewal vs 64/45-day certs; OCSP-dependent client after Let's Encrypt OCSP ended (2025-08-06) | ARI-aware ACME client; CRL/short-lived certs, no OCSP hard-fail |
| Logins slow under load, memory spikes | Argon2 memory x concurrency too high | semaphore, tune parameters, rate-limit |
| "Encrypted" PII still searchable in logs/backups | plaintext copies before encryption | encrypt at ingestion, scrub logs, re-encrypt backups |

## Security
- Threat-model the key, not the cipher: who can call `kms:Decrypt`? An app role that can decrypt everything makes app-level encryption a formality; scope by encryption context/tenant.
- Side channels: compare in constant time; avoid secret-dependent branches in custom code; use library implementations only.
- Backups and exports: wrapped DEKs travel with data; KEK access does not; test restore with key access.
- Do not log keys, nonces with plaintext, decrypted values, or full tokens.

## Performance
- AES-GCM uses AES-NI on servers; ChaCha20-Poly1305 is faster on CPUs without AES instructions (many phones). Both handle GB/s; KMS round-trips (milliseconds) dominate: cache DEKs.
- Ed25519 sign/verify is cheap; RSA-3072 signing is slow: do not sign per request with RSA.
- Argon2/scrypt/bcrypt are deliberately slow: run off the event loop and rate-limit (see `security` Performance).
- PQ key exchange adds about a kilobyte to the TLS handshake (ML-KEM-768 public key 1184 bytes, ciphertext 1088 bytes); ML-DSA signatures are kilobytes (2420 bytes for ML-DSA-44): budget certificate chains carefully.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Round-trip and tamper | unit test: decrypt(encrypt(x)) == x; flip one byte of ct, tag, nonce or AAD -> throws | PASS/FAIL |
| Nonce uniqueness | test: 100k seals produce 100k distinct nonces | PASS/FAIL |
| Known-answer | encrypt NIST/RFC test vectors when wrapping low-level primitives | PASS/FAIL |
| TLS config | `openssl s_client -connect host:443 -tls1_1` fails; `-tls1_3` works; `testssl.sh host` / `sslyze` | weak protocol or cipher = FAIL |
| PQ hybrid | `openssl s_client -groups X25519MLKEM768 -connect host:443` (OpenSSL 3.5+) shows the negotiated group | informational |
| JWT | tests: `alg: none`, wrong alg, wrong aud/iss, expired -> rejected | PASS/FAIL |
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain cryptography-engineering` | high hit = FAIL |
| Secrets | `gitleaks detect` for committed keys | finding = rotate first |

## Review checklist
- [ ] AEAD only; no ECB, no unauthenticated CBC/CTR.
- [ ] Nonces random per message (or misuse-resistant mode); never constant.
- [ ] AAD binds record/tenant/version.
- [ ] Keys from KMS/secret store; envelope encryption with key ids; rotation path written down.
- [ ] Signatures/JWT: pinned algorithms, asymmetric where third parties verify, short TTL.
- [ ] Password hashing parameters per `security`, tuned for concurrency.
- [ ] TLS >= 1.2, modern profile, certificates automated (validity caps shrink to 47 days by 2029).
- [ ] Crypto inventory updated; PQ plan for long-lived secrets.

## Go deeper
- `primitives-and-libraries.md`: open for per-language library choice and exact APIs (Node, Web Crypto, Python, Go, Java, .NET, Rust), nonce budgets, KDFs, password-hash tuning, signatures, randomness, deterministic and searchable encryption.
- `keys-and-envelope.md`: open for KMS/HSM/Vault Transit envelope designs, key hierarchies per tenant, rotation and re-encryption runbooks, crypto-shredding, secrets in CI, key ceremony basics.
- `tls-tokens-pqc.md`: open for TLS and mTLS configuration, certificate lifetime changes (200 -> 47 days), JWT/JWE/PASETO pitfalls, E2EE basics (Signal, MLS), and the post-quantum migration status and plan in 2026.

## Sources
- https://openssl-library.org/news/openssl-3.5-notes
- https://github.com/FiloSottile/age
- https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html
- https://nvlpubs.nist.gov/nistpubs/ir/2026/NIST.IR.8547.pdf
- https://go.dev/doc/go1.26 ; https://letsencrypt.org/2025/12/02/from-90-to-45
- https://cabforum.org/2025/04/11/ballot-sc081v3-introduce-schedule-of-reducing-validity-and-data-reuse-periods/
- https://cyclonedx.org/news/cyclonedx-v1.7-released
- https://www.rfc-editor.org/rfc/rfc8452
- https://www.rfc-editor.org/rfc/rfc9420
