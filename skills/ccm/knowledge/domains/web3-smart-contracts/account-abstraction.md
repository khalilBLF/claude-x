# Account abstraction, EIP-7702 and signature verification

> Read when: ERC-4337 accounts, paymasters, factories or bundlers (`EntryPoint`, `UserOperation`, `validateUserOp`, `validatePaymasterUserOp`); EIP-7702 delegate contracts and type-4 transactions; verifying signatures from wallets that may be smart accounts (ERC-1271, ERC-6492, ERC-7739); passkey signers (P-256); "is EOA" checks; Sign-In-With-Ethereum backends. Verified: 2026-12-21 (eth-infinitism releases, EIP-7562, EIP-6492, EIP-7739, ethereum.org EIP-7702 and Fusaka pages, viem docs).

## Which account model you are dealing with
| Model | What runs the account | Traps |
|---|---|---|
| Plain EOA | secp256k1 key, no code | signatures recover with `ecrecover`; no batching |
| EIP-7702 delegated EOA | the EOA keeps its key but points its code to a delegate contract (type 4 transaction with an authorization list) | `code.length > 0`, `tx.origin` may be this account, storage of the old delegate stays |
| ERC-4337 smart account | contract validated by the `EntryPoint`, operations sent as `UserOperation`s by bundlers | may not be deployed yet when it signs; validation runs under bundler rules |
| Multisig / Safe-style | contract with owners and threshold | signatures checked through ERC-1271 |
Design every contract and backend so all four can use it, unless the product deliberately excludes one and says so.

## ERC-4337 EntryPoint versions
| Version | EntryPoint address | What changed |
|---|---|---|
| v0.7 | `0x0000000071727De22E5E9d8BAf0edAc6f37da032` | simulation functions moved off the deployed EntryPoint; 10 % penalty on unused execution gas; `postOp` called once with a `gasPrice` argument; optional `executeUserOp()` |
| v0.8 (npm `@account-abstraction/contracts` latest 0.8.0) | `0x4337084d9e255ff0702461cf8895ce9e3b5ff108` | native EIP-7702 authorizations; UserOperation hash and signatures are EIP-712; `Simple7702Account`; factories must require `msg.sender == entryPoint.senderCreator()` (stops `initCode` front-running); no penalty when unused gas is under 40,000; zero-address paymaster rejected |
| v0.9 (tag v0.9.0; npm only `0.9.0-rc.1`) | `0x433709009B8330FDa32311DF1C2AFA402eD8D009` | separate `paymasterSignature` field (paymaster can sign after the user); `initCode` ignored when the account exists (parallel nonces before deployment); validity ranges in block numbers; `getCurrentUserOpHash()`; `EIP7702AccountInitialized` event |
Rules that follow: an account, paymaster and bundler must agree on one EntryPoint version; hard-code the address per version and chain from the release notes, never from a blog or a dependency's README; upgrading an account to a new EntryPoint is a migration with its own tests.

## Writing accounts, factories and paymasters
- `validateUserOp` checks the signature, nonce and prefund only; on a signature mismatch it returns `SIG_VALIDATION_FAILED` (1) instead of reverting (any other error reverts), packed with 6-byte `validUntil`/`validAfter` timestamps. Execution logic belongs in the call phase.
- Validation runs under ERC-7562 (status: Review) mempool rules: no environment opcodes (`ORIGIN`, `TIMESTAMP`, `NUMBER`, `BLOCKHASH`, `COINBASE`, `GASPRICE`, `BASEFEE`, `PREVRANDAO`, blob opcodes), no `CREATE` outside the factory path, `GAS` only right before a call, `BALANCE`/`SELFBALANCE` only for staked entities, transient storage counted like storage, storage limited to the account's own slots and slots "associated" with its address. A user operation that breaks them is dropped by public bundlers even though it would execute on chain.
- Staking: factories and paymasters that need more than the minimal rules must stake in the EntryPoint (unstake delay at least one day). Entities whose operations pass first validation but fail at inclusion get throttled, then banned, so validation that depends on state others can change (an oracle price, a shared counter) costs you the mempool.
- Factories: deterministic `CREATE2` addresses from owner + salt; return the existing address if already deployed; on v0.8+ check the sender creator. Anyone can call a factory, so the initial owner must come from the salted parameters, never from `msg.sender`.
- Paymasters: you pay gas for strangers. Bound what you sponsor (allow-listed targets and selectors, per-user limits, deadline in the signed data), charge or limit in `postOp`, and keep the deposit topped up but small. A verifying paymaster's off-chain signer is a hot key: rate-limit it and sign only operations you priced.
- Nonces are two-dimensional (192-bit key, 64-bit sequence: `key << 64 | seq`); use separate keys for independent flows, not random values that the UI cannot track.
- Tests: run against the real EntryPoint contract in Foundry; check `handleOps` gas, signature failure paths, paymaster `postOp` with a reverting execution, and that validation passes a bundler's rule checker before testnet.

## EIP-7702 delegation
- Type-4 transaction; each authorization carries chain id, delegate address, account nonce and the EOA's signature. Chain id `0` makes the authorization valid on every EVM chain, so wallets and apps must never request it casually.
- Delegating to the zero address resets the delegation. Re-delegating keeps the old storage: a new delegate that reads the same slots with other types misbehaves, so delegates should use ERC-7201 namespaced storage.
- Initialisation is front-runnable if `init` is a separate unsigned call: use an `initWithSig` that verifies the EOA's own signature over the parameters, or allow init only from the EntryPoint.
- Delegate to small, audited, immutable contracts deployed with `CREATE2`; never delegate to a proxy whose admin can swap logic, because that admin then controls every delegating EOA.
- `msg.sender == tx.origin` no longer proves "no contract in the call chain" and `code.length == 0` no longer proves "EOA": use `nonReentrant` for reentrancy and accept contract callers.

## Verifying signatures from any wallet
| Where | Use | Avoid |
|---|---|---|
| Solidity | OZ `SignatureChecker.isValidSignatureNow(signer, hash, sig)` (ECDSA for no-code signers, ERC-1271 otherwise) | bare `ecrecover` (malleable `s`, returns `address(0)` on invalid input, no smart accounts) |
| TypeScript (viem) | `publicClient.verifyMessage` / `verifyTypedData` actions: EOAs, deployed accounts (ERC-1271), undeployed accounts (ERC-6492) and pre-delegated EOAs (ERC-8010) | the `verifyMessage` / `recoverMessageAddress` utilities, which only handle EOAs |
| Backends in other stacks | an RPC `eth_call` to `isValidSignature`, plus 6492 unwrapping | comparing a recovered address only |
- ERC-1271: `isValidSignature(bytes32 hash, bytes signature)` returns `0x1626ba7e` when valid. The check needs chain state, so pin the chain and block you verified against.
- ERC-6492 (Final): an undeployed account wraps its signature as `abi.encode(factory, factoryCalldata, innerSig)` followed by a 32-byte suffix of repeated `0x6492`; the verifier deploys or simulates the deployment, then calls `isValidSignature`, and only falls back to `ecrecover` when there is no code and no wrapper.
- Replay across accounts: when one key owns several smart accounts, a signature over a hash that omits the account address (Permit2-style hashes) works for all of them. ERC-7739 (Draft) binds it by re-hashing inside a nested EIP-712 `TypedDataSign`/`PersonalSign` struct with the account's domain; prefer account implementations that do this, and always include the verifying contract and chain id in your own EIP-712 domains.
- Sign-in flows: verify against the chain id in the message, check nonce, domain and expiry, and use the action-style verification above so smart-wallet users can log in.

## Passkeys and P-256
- Fusaka (mainnet 2025-12-03) added the secp256r1 verification precompile at `0x100` (EIP-7951, 160-byte input, 32-byte output), superseding RIP-7212 on L2s. Smart accounts can verify WebAuthn passkey signatures cheaply on chains that have it; check each target chain before relying on it and keep a Solidity fallback or refuse the chain.
- WebAuthn signatures sign over `authenticatorData` and `clientDataJSON`, not the raw hash: verify the challenge field equals the user-operation hash, and the origin/rpId you expect.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Smart-wallet users cannot log in or sign permits | EOA-only verification (`ecrecover`, utility verify) | ERC-1271 + ERC-6492 verification |
| UserOperation simulates fine but bundlers reject it | ERC-7562 violation (banned opcode, unassociated storage, unstaked entity) | move logic to execution, stake, or use associated storage |
| Paymaster drained by spam | sponsorship without limits | allow-list targets, per-user caps, signed deadlines, `postOp` accounting |
| Attacker initialises a freshly delegated EOA | unsigned `init` after delegation | `initWithSig` or EntryPoint-only init |
| Delegated EOA behaves oddly after switching wallets | old delegate's storage reused | ERC-7201 namespaces in delegates |
| Account address differs across chains | factory or init parameters differ | same factory, salt and init data everywhere; deterministic factory |

## Sources
- https://github.com/eth-infinitism/account-abstraction/releases (v0.7-v0.9 addresses and changes)
- https://eips.ethereum.org/EIPS/eip-4337 (SIG_VALIDATION_FAILED, validationData, 192/64-bit nonce) ; https://eips.ethereum.org/EIPS/eip-7562 ; https://eips.ethereum.org/EIPS/eip-6492 ; https://eips.ethereum.org/EIPS/eip-7739
- https://ethereum.org/roadmap/pectra/7702.md ; https://ethereum.org/roadmap/fusaka.md
- https://viem.sh/docs/actions/public/verifyMessage
- npm registry dist-tags for `@account-abstraction/contracts` (2026-12-21)
