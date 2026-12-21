# Solana programs with Anchor 1.x: accounts model, security, testing, clients

> Read when: `Anchor.toml`, `programs/*/src/lib.rs` with `#[program]`, `declare_id!`, `anchor_lang`/`anchor_spl`, `@anchor-lang/core`, `@solana/kit`, `@solana/web3.js`, PDAs, CPIs, SPL Token / Token-2022, compute budget and priority fees, Surfpool/LiteSVM/Mollusk tests, upgrading from Anchor 0.3x. EVM contracts stay in MODULE.md and the other deeper files. Verified: 2026-12-21 (Anchor 1.0.0 release notes, Solana fees and transactions docs, Kit migration guide, Agave 4.0 notes, Agave 4.2 and Alpenglow upgrade pages).

## The mental model EVM developers miss
- Programs are stateless; **all state lives in accounts passed into each instruction**. The caller chooses which accounts to pass, so every account is attacker-controlled input until validated (owner, type, signer, writability, address/seeds).
- Account data is a byte buffer; Anchor's `Account<'info, T>` checks the owner program and the 8-byte discriminator before deserializing. `UncheckedAccount` checks nothing and must carry a `/// CHECK:` comment explaining why that is safe.
- PDAs (program derived addresses) are addresses without private keys derived from seeds + program id; the program "signs" for them in CPIs with the seeds. Seeds are your primary-key design: include every dimension that makes the account unique (`[b"vault", user.key().as_ref(), mint.key().as_ref()]`).
- Rent: accounts must hold a rent-exempt lamport balance proportional to size; closing an account returns those lamports. Account size is fixed at creation (realloc is possible but explicit).
- Compute: default 200,000 CU per instruction, at most 1,400,000 CU per transaction; base fee 5,000 lamports per signature; priority fee = `ceil(cu_price_micro_lamports * cu_limit / 1,000,000)` lamports. Set a tight `SetComputeUnitLimit` from simulation (plus ~10-20% headroom) because the priority fee multiplies the *limit*, not the usage. Legacy/v0 transactions are size-capped (1,232 bytes, 64 accounts): use address lookup tables for many accounts, or opt in to the v1 format (SIMD-0296, Agave 4.2: up to 4,096 bytes; 96 accounts with SIMD-0596); indexers decoding raw bytes must understand v1.

## Cluster changes in 2026 (Agave 4.x, verified 2026-12-21)
| Change | Effect on programs and apps |
|---|---|
| Alpenglow live on mainnet since 2026-10-21 (epoch 1064, Agave 4.3): Votor replaces TowerBFT, finality targeted near 150 ms (was ~12.8 s) | `confirmed` and `finalized` now mean the same state and `confirmed` will be removed later: write new code against `finalized`; retune timeouts and retry loops built around 12.8 s; vote transactions left the blocks, so TPS and transaction-count dashboards drop without real activity change; `Clock.unix_timestamp` now comes from a leader-set value bounded by the parent |
| Slot time halved from 400 ms to 200 ms (final step epoch 1053, 2026-10-09) | a recent blockhash still lasts 150 blocks, now about 30 s: sign close to sending, or use durable nonces; slot-count deadlines in programs pass twice as fast in wall time |
| Rent per byte cut from 6,960 to 696 lamports (SIMD-0437, five feature gates in Agave 4.2, a fallback gate can restore it) | never hard-code rent: read `Rent::get()?.minimum_balance(len)` on chain and `getMinimumBalanceForRentExemption` off chain |
| Agave 4.0 (2026-05-19): at most 255 account references per instruction (SIMD-0406); syscall arguments must point into input, heap or stack (SIMD-0459) with a reorganised sBPF memory layout (SIMD-0460); SBPFv3, P-token (lower-CU SPL Token, same instructions and layouts), BLS12-381 and alt_bn128 additions scheduled | rebuild and retest programs that do pointer tricks in syscalls; `cargo-build-sbf --debug` writes `program.so.debug`; RPC `getSignaturesForAddress` now errors (-32020) when `before`/`until` is not in the ledger instead of returning `[]` |
| Gate Alpenglow-specific logic on RPC `getAgGenesisCert` (`null` before migration; older nodes answer -32601), not on dates | `@solana/kit` exposes it from 8.3.0 |
Check what is active on your target cluster with `solana feature status` before relying on any scheduled gate.

## Anchor 1.0 changes that break 0.3x code (verified 2026-12)
| Change | What to do |
|---|---|
| TS client renamed `@coral-xyz/anchor` -> `@anchor-lang/core` | Update imports; IDL types import from `@anchor-lang/core` |
| Targets Solana 3.x (recommended 3.1.10) | Upgrade the toolchain before the Anchor bump |
| `anchor test`/`localnet` default to Surfpool (>= 1.1.2) | Install Surfpool or pass `--validator legacy`; `anchor init` now templates LiteSVM tests |
| Duplicate mutable accounts rejected by default | Mark intentional duplicates `#[account(mut, dup)]`; otherwise the old silent aliasing bug is now an error (good) |
| `CpiContext` lost the `program` field | `CpiContext::new(Token::id(), accounts)` |
| Legacy on-chain IDL instructions removed (Program Metadata Program instead) | Close existing IDL accounts with the 0.32.1 CLI *before* deploying a 1.0 build |
| Multiple `#[error_code]` blocks, `#[instruction(..)]` mismatches, unsupported IDL types | Now compile errors: fix rather than suppress |
| `AccountInfo` in `#[derive(Accounts)]` warns | Use `UncheckedAccount` with `/// CHECK:` |
| `anchor build` checks declared program id vs keypair | Keep `declare_id!` and `target/deploy/*-keypair.json` in sync |
| `anchor-client` no longer re-exports all of `solana-sdk`; Borsh 1.5.7 | Add `solana-pubkey` etc. explicitly; check Borsh in `Cargo.toml` |

## Vulnerability classes (Sealevel) and the Anchor guard
| Class | Exploit | Guard |
|---|---|---|
| Missing signer check | Anyone acts as the authority | `Signer<'info>` or `has_one = authority` with the authority as `Signer` |
| Missing owner check | Fake account with crafted bytes from another program | `Account<'info, T>` / `InterfaceAccount` (owner + discriminator); manual `owner ==` only when unavoidable |
| Type cosplay | Account of type A passed where B is expected | Discriminators (Anchor default); never hand-roll deserialization without one |
| Wrong PDA / non-canonical bump | Attacker passes a different PDA or bump | `seeds = [...], bump` (canonical bump stored in the account, reuse `bump = state.bump`) |
| Arbitrary CPI | Program calls whatever "token program" the user passed | `Program<'info, Token>` / `Interface<'info, TokenInterface>`; check program ids before `invoke` |
| Account relationships not enforced | Vault of user A used with user B's position | `has_one`, `constraint = a.mint == b.mint`, seeds that include the related keys |
| Duplicate mutable accounts | Same account as `from` and `to` doubles balances | Anchor 1.0 rejects by default; keep it that way |
| Closing accounts | "Revival" within the same transaction, or lamports sent to an attacker | `close = destination` constraint (zeroes data, sets discriminator, moves lamports); never close by only draining lamports |
| Integer overflow | Release builds wrap without `overflow-checks` | `overflow-checks = true` in `[profile.release]`; `checked_*` math on balances |
| Reinitialization | `init_if_needed` lets an attacker reset state | Prefer `init`; with `init_if_needed` check an `is_initialized` flag/authority |
| Stale data after CPI | Account changed by the callee, struct still old | `account.reload()?` after CPIs that modify it (1.0 re-validates owner) |
| Remaining accounts | Unvalidated `ctx.remaining_accounts` | Validate owner, signer, seeds for each manually |
| Token-2022 surprises | Transfer fees/hooks change received amount | Use `token_interface`, read mint extensions, measure post-transfer balances, `transfer_checked` with decimals |

## Program patterns
- Store `bump` in each PDA account at `init`; use `bump = account.bump` later (saves CU and avoids non-canonical bumps).
- Size accounts explicitly: `space = 8 + T::INIT_SPACE` with `#[derive(InitSpace)]`; strings/vectors get `#[max_len(n)]`. Leave versioning room (a `version: u8` field, or reserved bytes) because data layout migrations need realloc and a migration instruction (Anchor 1.0 has a `Migration<'info, From, To>` account type).
- Authority pattern: a `config` PDA holding `admin: Pubkey`, changed only via two-step transfer; upgrade authority of the program itself on a multisig (Squads or similar), or set to none once final.
- Events: `emit!` (log-based, may be truncated) or `emit_cpi!` (self-CPI, robust for indexers); indexers should not rely on log parsing alone.
- Errors: one `#[error_code]` enum with stable numbering; clients map codes from the IDL.

## Testing ladder (fast to slow)
| Tool | Use for | Notes |
|---|---|---|
| Mollusk | Single-instruction unit tests in Rust, CU measurement | Fastest; no full bank |
| LiteSVM | Multi-instruction flows in Rust/TS in-process | Default `anchor init` template in 1.0; time-travel and account injection |
| Surfpool | Local validator for `anchor test`, mainnet account cloning | Default backend in 1.0; use for integration and client tests |
| Devnet | Wallet/UX checks, real RPC behaviour | Never the only test layer |
Write exploit tests for each Sealevel row above (wrong signer, fake owner, duplicate account, wrong bump) and assert the specific Anchor error code. Fuzz instruction sequences with Trident when value at risk is high.

## Clients (TypeScript), 2026
- New code: `@solana/kit` (functional API: `Address` via `address()`, `createSolanaRpc`, transaction messages, `lamports()`), wallets through Wallet Standard via `@solana/kit-plugin-wallet`/`@solana/react`; program instructions from `@solana-program/*` or a Codama-generated client from your IDL.
- Legacy: `@solana/web3.js` v1 is being phased out; v3 keeps the class API (`Connection`, `PublicKey`) on Kit internals as a bridge. Existing wallet-adapter apps can stay, new ones should not start there.
- Amounts are u64: keep them as `bigint` end to end; format with the mint's `decimals`, never `Number`.
- Confirmation levels: `processed` (executed in a bank, may roll back) and `finalized` (credit money here; since Alpenglow `confirmed` is the same state and is slated for removal). Credit deposits only at `finalized`, and dedupe by signature.
- Blockhash expiry: a transaction is valid for 150 blocks after its recent blockhash (about 30 s at 200 ms slots); on resend after expiry rebuild with a new blockhash, or use durable nonces for offline signing; always check whether the old signature landed before re-sending a value transfer.
- Priority fees: estimate from recent fees for the *accounts you write* (local fee markets), simulate to set the CU limit, and retry with backoff; never spin on resubmission.

## Deploy and upgrade
- Program upgrade authority = multisig; deploys go through a proposal with the verifiable build hash. Use verifiable builds (`anchor build --verifiable` / solana-verify) so explorers can match source.
- Buffer accounts from failed deploys hold SOL: close them (`solana program close --buffers`) after checking ownership.
- Keypairs: deploy keys in hardware wallets or keystores, never in the repo; same rule as MODULE.md rule 1 (no real keys or seed phrases anywhere).

## Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| `AccountNotInitialized` / `AccountDiscriminatorMismatch` | Wrong account passed (client derived PDA with other seeds) | Account created by an older layout | Program id mismatch between client and `declare_id!` |
| `ConstraintSeeds` | Seed order/encoding differs between client and program (`u64` little-endian bytes, string vs pubkey) | Bump not stored/reused | Wrong program id in derivation |
| `exceeded CUs meter` | CU limit set from a lucky simulation | Logging (`msg!`) in loops | Deserializing large accounts (use zero-copy) |
| Transaction too large | Too many accounts | No address lookup table | Instruction data not compacted |
| Tx "succeeds" then disappears | Read at `processed` | Blockhash expired, resend built a different tx | Fork rollback |
| `anchor test` fails after upgrade | Surfpool missing (`--validator legacy`) | Old IDL accounts not closed | Duplicate mutable account now rejected |

## Sources
- Anchor 1.0.0 release notes: https://www.anchor-lang.com/docs/updates/release-notes/1-0-0 (facts)
- Solana fees and compute: https://solana.com/docs/core/fees (facts)
- Solana Kit migration (web3.js compat): https://solana.com/developers/docs/frontend/web3-compat.md (facts)
- Sealevel attacks examples (coral-xyz): https://github.com/coral-xyz/sealevel-attacks (no license file found: facts only, own words)
- Solana transactions (size, v1, blockhash validity): https://solana.com/docs/core/transactions (facts, 2026-12-21)
- Agave 4.0 patch notes: https://www.anza.xyz/blog/agave-4.0-patch-notes ; Agave 4.2 overview: https://solana.com/upgrades/agave-4-2-release-overview ; Alpenglow: https://solana.com/upgrades/alpenglow (facts)
