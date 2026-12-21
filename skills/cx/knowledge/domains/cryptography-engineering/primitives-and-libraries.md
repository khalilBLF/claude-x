# Primitives and libraries per language

> Read when: writing or reviewing code that encrypts, signs, MACs, derives keys or hashes passwords in a specific language; choosing between libraries; sizing nonces or Argon2 parameters; designing searchable or deterministic encryption. Verified: 2026-12-21.

## 1. Pick the highest-level API that fits
| Language | First choice | Lower-level, if needed | Do not |
|---|---|---|---|
| Node.js | libsodium (`sodium-native`, `libsodium-wrappers`), or `node:crypto` AES-256-GCM / ChaCha20-Poly1305 with the pattern in MODULE.md | `crypto.subtle` (same API as browsers) | `createCipher` (removed), `crypto-js` for new code, `aes-*-ecb` |
| Browser | Web Crypto `crypto.subtle` (AES-GCM, ECDH, ECDSA, HMAC, HKDF, PBKDF2; Ed25519/X25519 where the runtime supports them: feature-detect) | libsodium.js (WASM) | keys in `localStorage`; prefer non-extractable `CryptoKey` in IndexedDB |
| Node Web Crypto (server) | Ed25519/X25519 stable since 22.13/23.5; 24.7 adds ML-KEM (`encapsulateBits`/`encapsulateKey`), ML-DSA, ChaCha20-Poly1305, AES-OCB, SHA-3; 24.8 adds Argon2 and KMAC; 26.10 hybrid `MLKEM768-X25519` | the PQ methods are "active development" stability: pin the Node version | assuming browser parity (browsers lack these) |
| Python | `cryptography` (`AESGCM`, `ChaCha20Poly1305`, `Ed25519PrivateKey`, `HKDF`, `Scrypt`, Argon2id since 44 with OpenSSL 3.2+; ML-KEM, ML-DSA, HPKE since 47; latest 51.0.1, 2026-12-03; OpenSSL 1.1.x dropped in 47), `argon2-cffi`, PyNaCl | `cryptography.hazmat` primitives | PyCrypto (dead), `MODE_ECB`, `random` for keys |
| Go | `golang.org/x/crypto/chacha20poly1305`, `crypto/aes`+`crypto/cipher` GCM, `crypto/ed25519`, `crypto/hkdf` (std since 1.24), `crypto/mlkem` (1.24+), `crypto/hpke` (1.26, RFC 9180 incl. PQ hybrid KEMs), `x/crypto/argon2` | Go 1.26 ignores the `rand io.Reader` argument of key generation and signing (always secure randomness; tests use `testing/cryptotest.SetGlobalRandom`) and deprecates RSA PKCS#1 v1.5 encryption | `math/rand` for secrets |
| Java/Kotlin | Tink (`Aead`, `DeterministicAead`, `StreamingAead`, KMS envelope) | JCA `AES/GCM/NoPadding`, `Ed25519` (JDK 15+), ML-KEM/ML-DSA (JDK 24, JEP 496/497) | `Cipher.getInstance("AES")` (ECB default), `RSA/ECB/PKCS1Padding` for new designs |
| .NET | `AesGcm`, `ChaCha20Poly1305`, `ECDsa`, `HKDF`, `Rfc2898DeriveBytes.Pbkdf2` (SHA-256, 600k), ASP.NET Core Data Protection for app secrets | | `RijndaelManaged`, `AesManaged` with ECB/CBC and no MAC |
| Rust | RustCrypto AEADs (`aes-gcm`, `chacha20poly1305`), `ring`, `ed25519-dalek`, `argon2`, `aws-lc-rs` (FIPS option) | | hand-rolled constant-time code |
| CLI / files | `age` (and `age-plugin-yubikey` for hardware), `sops` + age/KMS for config secrets | `openssl enc` (no AEAD by default, weak KDF unless `-pbkdf2 -iter`) | GPG for new automation unless an ecosystem demands it (Maven Central does) |

## 2. AEAD details that bite
- **AES-GCM**: 96-bit nonce; random nonces OK for about 2^32 messages per key (NIST SP 800-38D bound), then rotate. Tag 16 bytes; never accept shortened tags (pass `authTagLength: 16` in Node so short tags are rejected). Max ~64 GiB per message: chunk large data (or use `secretstream`/Tink `StreamingAead`).
- **ChaCha20-Poly1305 (IETF)**: 96-bit nonce, same reuse rules. **XChaCha20-Poly1305**: 192-bit nonce, random always fine.
- **AES-GCM-SIV** (RFC 8452): nonce reuse leaks only equality of identical messages; good for key-wrapping style or distributed writers that cannot coordinate nonces.
- **AAD**: authenticated, not encrypted; use it for record id, tenant, schema version, key id.
- **Fernet** (Python): AES-128-CBC + HMAC-SHA256 with a timestamp; acceptable for small tokens, no AAD, no key ids beyond `MultiFernet` rotation; prefer AESGCM with your envelope format for new data.
- Decrypt-then-act only after the tag verifies; streaming APIs that release plaintext before the final tag check (raw GCM streaming) must buffer or use a chunked AEAD construction.
- **Key commitment**: AES-GCM, ChaCha20-Poly1305 and AES-GCM-SIV are not key-committing: one ciphertext can be crafted to decrypt validly under two different keys. That matters when the attacker can choose ciphertexts and the key is one of several (multi-recipient messages, abuse reporting/message franking, keys derived from passwords where a "partitioning oracle" tests many guesses per decryption). Fix: a committing construction (AWS Encryption SDK committing suites, or prepend `HMAC(key, "commit")`/a KDF-derived commitment and check it before decrypting).
- **Encrypt to a public key**: HPKE (RFC 9180) is the standard now (Go 1.26 `crypto/hpke`, `cryptography` 47+, Tink HybridEncrypt); libsodium `crypto_box_seal` or `age` for simpler cases. Never RSA PKCS#1 v1.5, never hand-built ECDH + AES.

## 3. KDFs and key separation
- HKDF (RFC 5869): `extract` with a salt (random or fixed per app), `expand` with an `info` label per purpose (`"invoices/v1/enc"`, `"invoices/v1/blind-index"`). One master secret, many independent keys.
- Never derive encryption keys from passwords with a fast hash; use Argon2id (or scrypt/PBKDF2 under constraints) with a stored salt and parameters.
- Key wrapping: KMS `Encrypt`/`Decrypt`, or AES-KW (RFC 3394)/AES-KWP, or AEAD with the KEK; store the algorithm id.

## 4. KDF and passwords: tuning, not just parameters
The baseline parameters live in `security` (argon2id m=19 MiB, t=2, p=1 or the equivalent OWASP rows: m=46 MiB/t=1, m=12 MiB/t=3, m=9 MiB/t=4, m=7 MiB/t=5). Tuning procedure:
1. Decide the peak concurrent password verifications per instance (login bursts, not average).
2. Memory budget = m x peak concurrency; it must fit with headroom. Example: 46 MiB x 50 concurrent = 2.3 GiB: too much for a 1 GiB container; use the 19 MiB or 12 MiB rows and a semaphore.
3. Measure one hash on production hardware; keep p=1 unless your library parallelises within a hash usefully.
4. Store the full PHC string (`$argon2id$v=19$m=19456,t=2,p=1$salt$hash`) and rehash on login when parameters change.
5. RFC 9106 section 4 (verified): FIRST RECOMMENDED Argon2id t=1, p=4, m=2 GiB; SECOND RECOMMENDED t=3, p=4, m=64 MiB; both 128-bit salt, 256-bit tag. Fit for local key derivation (disk or vault unlock), far too heavy for concurrent server logins.
- Pepper: an HMAC key in KMS/secret store applied before or after hashing; rotating it requires a user reset path (OWASP); worth it when the DB is the likely leak.
- bcrypt: cost >= 10 and a 72-byte input cap; pre-hash only as `bcrypt(base64(hmac-sha384(password, pepper)))` per OWASP to avoid NUL truncation and hash shucking.
- FIPS environments: PBKDF2-HMAC-SHA256 600,000 iterations (SHA-512: 220,000).

## 5. Signatures
| Algorithm | Use | Notes |
|---|---|---|
| Ed25519 | default for new systems (webhooks, internal tokens, release signing) | deterministic, 64-byte signatures; verify with libraries that reject non-canonical encodings |
| ECDSA P-256 | FIPS/WebAuthn/Apple/JWT ES256 ecosystems | needs good randomness or RFC 6979 deterministic nonces; signature malleability: normalise if signatures are used as ids |
| RSA-PSS 3072 | interop with RSA-only verifiers | slow signing; PKCS#1 v1.5 signatures still common and acceptable for verification of legacy, avoid for new designs |
| ML-DSA (FIPS 204) | post-quantum signatures where verifiers support it (OpenSSL 3.5, JDK 24, Go/BoringSSL roadmap) | KB-sized signatures and keys; hybrid/composite certificate standards still settling |
Sign the exact bytes you will verify (canonical JSON is a trap: sign the raw body or a defined canonical encoding), include a timestamp and audience, and reject old timestamps.

## 6. Randomness
- OS CSPRNG only; in containers it is fine (getrandom). Never seed a PRNG with time for anything secret.
- Token sizes: 128 bits minimum, 256 bits for long-lived secrets; encode with base64url.
- UUIDv4 has 122 random bits from a CSPRNG in mainstream libraries: acceptable as an unguessable id but not a credential you rotate; UUIDv7 carries a timestamp and fewer random bits: never a secret.
- OTPs: uniform digits from the CSPRNG (`crypto.randomInt(0, 1_000_000)`), not `% 10**6` on a biased source.

## 7. Searchable and deterministic encryption
| Need | Technique | Leakage |
|---|---|---|
| Exact-match lookup (email) | blind index: `HMAC(k_idx, normalise(email))` in an indexed column + AEAD ciphertext in another | equality of values; brute force if low entropy: truncate the index to cut certainty, rate-limit lookups |
| Deterministic encryption (joins) | Tink `DeterministicAead` (AES-SIV) | equality; same as above |
| Range queries | avoid application crypto; keep in a restricted table or use database-native TDE + access control | order-revealing schemes leak a lot |
| Full-text search on secrets | do not; restrict access instead | |
Document the leakage in the design note so reviewers accept it consciously.

## 8. Symptom → first three checks
| Symptom | 1 | 2 | 3 |
|---|---|---|---|
| "Unsupported state or unable to authenticate data" (Node) | wrong key/key id | AAD mismatch (encoding, order) | tag sliced from the wrong offset |
| `InvalidTag` (Python) | nonce stored/decoded wrongly | AAD differs | data truncated in DB column (base64 length) |
| Decrypts on one service, not another | different key version or KMS context | base64 vs base64url | Buffer/string encoding (utf8 vs latin1) |
| Signature valid locally, invalid at receiver | re-serialised JSON | newline/whitespace changes | different hash/encoding (DER vs raw r||s for ECDSA) |

## Sources
- RFC 9106 Argon2: https://www.rfc-editor.org/rfc/rfc9106.html ; OWASP Password Storage Cheat Sheet: https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html
- Node.js Web Crypto history: https://nodejs.org/api/webcrypto.html ; pyca/cryptography changelog: https://cryptography.io/en/latest/changelog/ ; Go 1.26: https://go.dev/doc/go1.26
- RFC 8452 AES-GCM-SIV: https://www.rfc-editor.org/rfc/rfc8452
