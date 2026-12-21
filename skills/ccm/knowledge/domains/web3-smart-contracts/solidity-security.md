# Solidity security in depth

> Read when: writing or reviewing Solidity that will hold value, preparing for an audit, upgrading a proxy, or migrating compiler/library versions.

Facts verified 2026-12-18 against soliditylang.org, OpenZeppelin docs/releases and ethereum.org (facts only, own words). Code is illustrative; test it before use.

## Compiler and library status
- Solidity 0.9.0 (2026-12-08) is the first breaking release since 0.8. It removes ABI coder v1 and the `pragma abicoder v2`/`ABIEncoderV2` pragma, virtual modifiers, comparison of internal function pointers, EVM versions older than Constantinople, and the SMTChecker BMC engine. Wait for your libraries and tools to support it before migrating deployable code.
- 0.8.x stays the production line for now. Recent patch notes that matter: 0.8.39 (2026-11-19) fixed storage corruption with recursive structs; 0.8.34 fixed a high-severity bug when `delete` is used on transient storage in the IR pipeline; 0.8.35 added an `erc7201` builtin for namespaced storage slots; 0.8.36 removed EOF support; 0.8.31 made `osaka` the default EVM version. Always read the release's bug list for the version you deploy.
- Default EVM version may be newer than your target chain supports: set `evm_version` explicitly per chain (some L2s lag).
- OpenZeppelin Contracts 5.7.0 (2026-07-30): EIP712 name and version must each be at most 31 bytes; adds Create3, ERC-4337 paymasters and cross-chain bridge helpers; several contracts need `pragma ^0.8.24` or newer. Minor and patch releases keep storage layout compatible for upgradeable contracts; never upgrade a deployed proxy across a major version.

## Protocol changes that move contract assumptions
- Fusaka (mainnet 2025-12-03): per-transaction gas cap 16,777,216 (EIP-7825); `CLZ` opcode (EIP-7939); secp256r1 precompile at `0x100` (EIP-7951, replaces RIP-7212); MODEXP inputs capped at 1,024 bytes each and repriced (EIP-7823/7883, minimum 500 gas); blob reserve price (EIP-7918).
- Glamsterdam (EIP-7773; Sepolia 2026-10-06, Hoodi 2026-12-15, mainnet tentatively 2027-01-26, not yet fixed in the meta EIP): contract code limit 24 KiB -> 64 KiB (EIP-7954); higher gas for state creation (EIP-8037) and state access such as `EXTCODESIZE`/`EXTCODECOPY` (EIP-8038); resource-based intrinsic gas (EIP-2780; ethereum.org quotes about 204,600 gas for a transfer that creates an account); every non-zero ETH transfer or burn emits a log (EIP-7708); block gas accounting without refunds (EIP-7778); calldata floor and access-list costs up (EIP-7976/7981); `SLOTNUM` opcode (EIP-7843); deterministic factory predeploy at one address on all EVM chains (EIP-7997); SELFDESTRUCT burn removed (EIP-8246); ePBS and block-level access lists (EIP-7732/7928).
- Consequences: never hard-code gas amounts for calls or relayed transactions; keep size limits per chain (L2s adopt forks at different times) and keep `forge build --sizes` in CI even after 64 KiB arrives; re-run gas snapshots and keeper/relayer budgets on a Hoodi fork before the mainnet date; indexers that reconstruct ETH movements from traces can switch to the EIP-7708 logs once live.

## Vulnerability classes
### Reentrancy
```solidity
// vulnerable: external call before state update
function withdraw() external { uint256 a = bal[msg.sender]; (bool ok,) = msg.sender.call{value: a}(""); require(ok); bal[msg.sender] = 0; }
// fixed: effects first, guard, and handle failure
function withdraw() external nonReentrant { uint256 a = bal[msg.sender]; bal[msg.sender] = 0; (bool ok,) = msg.sender.call{value: a}(""); require(ok, "send failed"); }
```
Variants: cross-function (two functions share state), cross-contract, read-only (a view function returns stale state mid-call and another protocol prices on it), ERC-777/ERC-1155/ERC-721 receiver hooks. Guard every entry point that touches the same state, and do not let other protocols read your views during a call that is mid-update.

### Access control
- Every state-changing external function: who may call it? Write it down per function; test the deny case.
- `Ownable2Step` or `AccessControl` with separate roles (minter, pauser, upgrader); `DEFAULT_ADMIN_ROLE` on a multisig behind a timelock.
- Initializers are access-controlled functions too: an unprotected `initialize` is an open door.

### Arithmetic and rounding
- 0.8 checks overflow, except inside `unchecked` blocks and in inline assembly; review every `unchecked`.
- Division rounds down: multiply before dividing, use `Math.mulDiv` for full-precision `a * b / c`, and choose rounding direction explicitly (in favour of the protocol: round shares down on deposit, up on withdraw).
- Downcasts truncate silently: use `SafeCast`.

### Token integration
| Token behaviour | Defence |
|---|---|
| No return value on `transfer` (USDT-style) | `SafeERC20.safeTransfer` |
| Fee on transfer | Credit `balanceAfter - balanceBefore` |
| Rebasing balances | Track shares, not balances, or refuse such tokens |
| `approve` race / non-zero to non-zero revert | `forceApprove`, or approve exact amounts |
| Decimals other than 18 | Read `decimals()` once, normalise in math |
| Pausable/blocklisting tokens | Assume transfers can fail; pull pattern |
| Hooks (ERC-777) | Reentrancy guard |

### Oracle and price manipulation
- Spot reserves of an AMM can be moved arbitrarily inside one transaction with a flash loan.
- Use a time-weighted average or an external oracle; check `updatedAt` staleness, answer bounds, sequencer uptime on L2s, and fall back or pause on failure.
- Liquidation and minting paths are the usual targets: simulate them with manipulated prices in fork tests.

### Front-running and MEV
- Any value-extractable transaction in the mempool can be sandwiched or front-run: require `minAmountOut`/`deadline` on swaps, use commit-reveal for auctions/games, avoid revealing secrets in calldata.
- Initialisation and deployment through factories can be front-run: deploy and initialise atomically, or use CREATE2 with salts bound to the deployer.

### Signatures
- EIP-712 typed data with a domain separator (name, version, chainId, verifying contract); per-signer nonces; deadline.
- Use OZ `ECDSA.recover` (rejects malleable `s`) or `SignatureChecker` to support contract wallets (ERC-1271).
- Never sign raw hashes users cannot read; never reuse a signature as both a permit and an order.

### Denial of service
- Unbounded loops over storage arrays; external calls inside loops; reliance on a recipient accepting ETH.
- Fusaka (2025-12-03) introduced EIP-7825: a per-transaction gas cap of 2^24 = 16,777,216 gas. Batch operations that used to fit in one large transaction may now revert; paginate. `eth_call` is not capped.

### Randomness
- `block.prevrandao`, timestamps and block hashes are influenceable or predictable; use a VRF or commit-reveal for anything with value.

### Account abstraction and EIP-7702 (Pectra, 2025-05-07)
- EOAs can delegate execution to contract code. `tx.origin == msg.sender` no longer proves the caller is a plain EOA; `extcodesize == 0` checks are also unreliable.
- An authorization signed with chain id 0 is valid on every chain: delegate only to immutable contracts deployed at the same CREATE2 address everywhere.
- Storage written under one delegate stays when the account re-delegates: new delegates must use namespaced storage and not assume a clean slate.
- Initialisation of a delegated account can be front-run: initialise with a signature from the EOA (`initWithSig` style).

## Upgradeable contracts (OZ rules)
1. Implementations use initializers, not constructors; call `_disableInitializers()` in the implementation constructor with the `@custom:oz-upgrades-unsafe-allow constructor` annotation.
2. Call parent initializers exactly once (`__X_init`), mark init functions `initializer` and later re-inits `reinitializer(n)`; custom functions that act as initializers can be annotated `@custom:oz-upgrades-validate-as-initializer`.
3. No initial values in field declarations (except `constant`; `immutable` only with the unsafe-allow annotation and care), no `selfdestruct` or `delegatecall` in implementations, no `new` to create contracts that should themselves be upgradeable.
4. Import from `@openzeppelin/contracts-upgradeable` for upgradeable parents.
5. Storage: never remove, reorder or change types of existing variables; add only at the end or, better, use ERC-7201 namespaced structs (`@custom:storage-location erc7201:<id>`, Solidity 0.8.20+).
6. Validate every upgrade with the OZ Upgrades plugin (Foundry or Hardhat) before proposing it; propose through the multisig/timelock, not an EOA.
7. UUPS: `_authorizeUpgrade` must be access-controlled; an implementation that removes `upgradeTo` bricks the proxy.

## ERC-4626 vaults
- First-depositor inflation attack: attacker deposits 1 wei, donates assets directly, and later depositors' shares round to zero.
- OZ's ERC4626 mitigates with virtual shares and assets plus a configurable `_decimalsOffset()` (default 0): a larger offset makes the attack more expensive. Also consider seeding the vault with a dead-shares deposit at deployment.
- Preview functions must match actual results within rounding direction rules from the standard; test `previewDeposit` vs `deposit` with fuzzing.

## Pre-audit checklist
- [ ] Specification: roles, invariants (for example "sum of balances == totalSupply", "vault solvent"), trust assumptions, external dependencies listed.
- [ ] Unit tests for every function including revert paths; fuzz tests on all math; invariant tests with handlers.
- [ ] Fork tests against real tokens/oracles on the target chain.
- [ ] `slither .` and `aderyn` run; every finding fixed or justified in writing.
- [ ] Compiler pinned to a patch without known relevant bugs; optimizer settings recorded.
- [ ] No `unchecked`, assembly or `delegatecall` without a comment explaining why it is safe.
- [ ] Admin powers documented, multisig + timelock plan, pause and caps planned.
- [ ] Deployment and upgrade scripts tested on a fork and on a testnet.
- [ ] Code frozen at a commit hash for the auditors.

## After the audit
- Fix findings in small commits; have the auditor review the fix diff.
- Re-run all tests and analysis; publish the report with the commit hash.
- Launch with limits, monitoring (balance and event alerts) and a bug bounty; raise limits gradually.

## Vyper and Solana notes
- Vyper 0.4.x is current (0.4.3 latest listed when checked; 0.4.2 fixed two low-severity advisories). Read the compiler's security advisories before choosing a version: past compiler bugs broke reentrancy locks.
- Anchor 1.x (Solana): the TS client moved to `@anchor-lang/core` (was `@coral-xyz/anchor`); duplicate mutable accounts must be declared with the `dup` constraint; Surfpool is the default local validator. Solana-specific classes: missing signer/owner checks, account substitution, PDA seed collisions, unchecked CPI targets.

Sources: https://soliditylang.org/blog/category/releases/ , https://github.com/OpenZeppelin/openzeppelin-contracts/releases , https://docs.openzeppelin.com/contracts/backwards-compatibility , https://docs.openzeppelin.com/upgrades-plugins/writing-upgradeable , https://www.openzeppelin.com/news/a-novel-defense-against-erc4626-inflation-attacks , https://ethereum.org/roadmap/pectra/7702.md , https://ethereum.org/roadmap/fusaka.md , https://docs.vyperlang.org/en/latest/release-notes.html , https://www.anchor-lang.com/docs/updates/release-notes/1-0-0 , https://eips.ethereum.org/EIPS/eip-7773 , https://ethereum.org/roadmap/glamsterdam.md (2026-12-21)
