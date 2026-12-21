# Key management, envelope encryption and rotation

> Read when: deciding where encryption keys live, designing per-tenant keys, using AWS KMS / Google Cloud KMS / Azure Key Vault / HashiCorp Vault Transit / an HSM, rotating keys or re-encrypting data, implementing crypto-shredding for erasure, or handling secrets in CI. Verified: 2026-12-21.

## 1. Key hierarchy (the default shape)
```
Root of trust (HSM-backed KMS key, never exported)
  └─ KEK per environment / tenant / data class   (KMS key or Vault Transit key, versioned)
       └─ DEK per object / record batch / file     (random 256-bit, generated locally or by KMS GenerateDataKey)
            └─ ciphertext (AEAD) + nonce + AAD; stored with: wrapped DEK, KEK id + version, algorithm id
```
- The application never sees the root or KEK material; it calls `GenerateDataKey` (returns plaintext + wrapped DEK) or generates locally and calls `Encrypt` to wrap.
- Cache plaintext DEKs in memory for a short TTL and bounded count; zero them on eviction when the language allows.
- Encryption context / AAD at the KMS level (`EncryptionContext` in AWS, AAD in GCP KMS and Vault) binds the wrapped DEK to the tenant/purpose and shows up in audit logs.

## 2. Choosing the KMS layer
| Option | Good for | Watch |
|---|---|---|
| Cloud KMS (AWS KMS, GCP Cloud KMS, Azure Key Vault) | apps on that cloud; IAM-scoped decrypt; audit logs; automatic KEK rotation | per-request cost and rate quotas: envelope, never per-row KMS calls on hot paths |
| HashiCorp Vault / OpenBao Transit | multi-cloud, on-prem, "encryption as a service", key versions with `min_decryption_version` | Vault availability becomes your data availability; seal/unseal operations |
| HSM (cloud HSM, on-prem) | regulatory, signing CAs, payment keys | operational cost; use via KMS integrations when possible |
| Tink with KMS (`KmsEnvelopeAead`) | client-side envelope in Java/Go/Python/C++ | keyset files contain wrapped keys: protect them anyway |
| `sops` + age/KMS | encrypted config files in git | decrypt only in the deploy step; never print values |
| KMS-held post-quantum keys | AWS KMS `ML_DSA_44/65/87` signing keys (code/firmware signing that must outlive 2035) and `ML_KEM_512/768/1024` keys (`ENCAPSULATE_DECAPSULATE`, 32-byte shared secret) | ML-DSA `RAW` signs messages up to 4 KB; larger inputs need `EXTERNAL_MU` (you compute the 64-byte mu per FIPS 204 6.2; not HashML-DSA); ML-KEM not in China regions; authenticate a peer's ML-KEM public key before encapsulating |
| Plain env var key | prototypes only | no rotation, no audit, leaked with the env |

## 3. Rotation runbooks
**KEK rotation (cheap, routine).** Enable automatic rotation in KMS (new key material, same key id; old versions still decrypt). Optionally rewrap stored DEKs in the background: `Decrypt(wrapped) -> Encrypt(new KEK)`; data ciphertext untouched.
**DEK rotation (expensive, targeted).** Needed after suspected DEK exposure, nonce-budget exhaustion, or algorithm change. Process: write new data with the new DEK version; background job reads `version < N`, decrypts, re-encrypts, writes with compare-and-swap on the row version; metrics on remaining old versions; retire the old DEK when the count is zero and backups that need it have expired.
**Algorithm migration.** Same as DEK rotation with the version prefix telling readers which algorithm to use; keep decrypt support for old versions until the last ciphertext is gone (including backups).
**Signing keys.** Publish new public key (JWKS with both `kid`s) -> wait for caches (at least the max JWKS cache TTL) -> start signing with the new key -> keep verifying old until the longest token/artefact lifetime passes -> remove old key.
**Compromise.** Revoke/disable the key in KMS, rotate, re-encrypt affected data, review KMS audit logs for decrypt calls from unexpected principals, and treat data protected only by that key as exposed.

## 4. Per-tenant keys and blast radius
- One KEK per tenant (or per tenant tier) limits a credential leak to one tenant and enables per-tenant erasure and "bring your own key" (BYOK/HYOK) for enterprise customers.
- Cost: KMS keys are billed per key per month in the major clouds; for thousands of tenants use one KEK per shard plus per-tenant DEKs with tenant id in the encryption context.
- Customer-managed keys: the customer can revoke access at any time; your app must degrade cleanly (clear error, no partial writes) when unwrap fails.

## 5. Crypto-shredding (erasure by deleting keys)
Works only when all of these hold:
1. Every copy of the personal data is encrypted under keys specific to that person or tenant (including search indexes, analytics exports, caches, logs).
2. No plaintext copies exist in backups taken before encryption; or those backups expire within the erasure deadline.
3. Key deletion is real: cloud KMS enforces a waiting period before destruction (schedule it and record the date); local DEKs are removed from every store, including old wrapped copies in backups.
4. The process is documented for the privacy team (see `privacy-compliance` for erasure duties).

## 6. Secrets that are keys: CI, apps, developers
- CI gets short-lived credentials via OIDC to the cloud (no static KMS access keys); decrypt permissions only in deploy jobs (`devops-cloud`).
- Apps get decrypt rights scoped by encryption context/tenant where the platform allows conditions.
- Developers: no production KEK access by default; break-glass with approval and logging.
- Never pass keys as CLI flags (shell history, `ps`); use files with 0600 permissions, env from the secret store, or KMS handles.
- Rotate on staff departure only what they could read; with KMS-held keys, removing IAM access is the rotation.

## 7. Key ceremony (when you run your own root or signing CA)
- Generate inside the HSM, never export; quorum (M-of-N) for activation; witnesses and a written script; record serials and fingerprints; store backups in separate locations; rehearse recovery once a year.
- Offline root CA, online intermediate with short validity; name constraints on the intermediate where your tooling supports them.

## 8. Design review questions
| Question | Bad answer |
|---|---|
| Who can decrypt all customer data? | "the app role" with no context conditions |
| What happens when KMS is down? | requests hang; no cached DEKs, no timeouts |
| How do we know which key encrypted this row? | "the current one" |
| How long until a leaked DEK is useless? | never rotated, no version field |
| Can we erase one customer? | "we delete rows" while backups and indexes keep plaintext |
| How are keys tested? | never restored from backup with key access |

## Sources
- AWS KMS post-quantum keys: https://docs.aws.amazon.com/kms/latest/developerguide/pqkeys.html
- NIST IR 8547 (final, October 2026): https://nvlpubs.nist.gov/nistpubs/ir/2026/NIST.IR.8547.pdf
