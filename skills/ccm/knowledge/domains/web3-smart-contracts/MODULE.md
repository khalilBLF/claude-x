# Web3 and smart contracts

> Load when: Solidity/Vyper contracts, `foundry.toml`, `hardhat.config.*`, `forge`/`cast`/`anvil`, OpenZeppelin, upgradeable proxies, ERC-20/721/1155/4626, account abstraction (ERC-4337, EIP-7702, ERC-1271/6492 signatures), dapp frontends with viem/wagmi, Solana programs with Anchor, deployment scripts, audits. Skip when: payments in fiat (`../payments-commerce/MODULE.md`), generic crypto price charts, wallet UX copy only. Pairs with: `../security/MODULE.md`, `../testing/MODULE.md`, `../frontend/MODULE.md`. Verified: 2026-12-21.

## Inspect first
1. Toolchain and versions: `foundry.toml` / `hardhat.config.*`, `pragma solidity`, `evm_version`, optimizer and `via_ir` settings, `forge --version`, lockfile for `@openzeppelin/contracts` and viem/wagmi.
2. Value at risk and roles: who can mint, pause, upgrade, withdraw; are those keys a multisig with a timelock?
3. Upgradeability: proxy type (UUPS, transparent, beacon, none), storage layout files, initializer protection.
4. External calls and token assumptions: fee-on-transfer, rebasing, ERC-777 hooks, tokens that return no bool, decimals not 18.
5. Price sources: spot AMM reserves (manipulable) vs TWAP vs oracle (staleness checks?).
6. Tests: unit, fuzz, invariant, fork tests; coverage of revert paths; `forge test` runtime.
7. Deployment: scripts, explorer verification, key handling (`--account`, hardware wallet), per-chain addresses.
8. Target chains: L1 vs L2, EVM version they support, gas limits (Fusaka caps a transaction at 2^24 gas).

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Language | Solidity 0.8.x, latest patch (0.8.39 fixed a storage bug with recursive structs) | 0.9.0 (2026-12-08) is breaking; npm `solc@latest` already resolves to 0.9.0, so pin `solc` in JS toolchains |
| Toolchain | Foundry 1.10.x/1.11.0 (tag 2026-12-17; 1.10 changed gas numbers: regenerate snapshots) | Hardhat 3 for TS-heavy teams; Hardhat 2 reaches end of life at Hegota mainnet or 2027-06-01, whichever is first |
| Library | OpenZeppelin Contracts 5.x (5.7.0; npm `latest` tag still 5.6.1) | Solady for gas-critical code, with extra review |
| Upgrades | Immutable by default | UUPS via OZ Upgrades plugin + ERC-7201 namespaced storage when upgrades are a product requirement |
| Admin | Multisig (for example Safe) + timelock, roles via `AccessControl` | EOA owner only on testnets |
| Static analysis | Slither 0.11.x + Aderyn | add Mythril/Halmos/Certora for high value |
| Frontend | viem 2.x (2.58) + wagmi 3.x (3.7) | viem 3 is prerelease only |
| Vyper | 0.4.x (0.4.3 latest listed) | |
| Solana | Anchor 1.x (1.2.2), `@solana/kit` 8.x, Surfpool/LiteSVM tests; mainnet on Agave 4.x with Alpenglow (use `finalized`, 200 ms slots) | native programs when the CU budget demands it (`solana-anchor.md`) |

## Rules
1. Safety first, two hard rules: never deploy to mainnet before the full test suite, static analysis, fuzz/invariant tests and an independent audit or contest sized to the value at risk; never handle a real private key or seed phrase in code, chat, `.env`, CI or logs (`cast wallet import` keystores or hardware wallets only; leaked keys are drained in minutes). If asked to skip either, explain the risk and stop at testnet, because deployed contracts hold real value and usually cannot be patched.
2. Follow checks-effects-interactions and add `ReentrancyGuard`/transient-storage guards on functions that call out, because reentrancy still drains contracts (including read-only reentrancy through view functions).
3. Restrict every privileged function with explicit roles, and put roles behind a multisig and timelock, because a single key is a single point of total loss.
4. Use `SafeERC20` and measure balance deltas for incoming tokens, because many tokens return no bool, charge fees or rebase.
5. Never use AMM spot prices as an oracle; use TWAPs or oracles with staleness and deviation checks, because flash loans move spot prices within one transaction.
6. Never use `tx.origin` for auth, or `tx.origin == msg.sender` / `msg.sender.code.length == 0` as an "is EOA" check, because EIP-7702 EOAs run code and constructors have none.
7. Pull payments over push: credit balances and let users withdraw, because one reverting recipient otherwise blocks everyone.
8. Bound loops over user-growing arrays, because unbounded loops hit the block or transaction gas cap and brick the function.
9. Protect upgradeable contracts: `_disableInitializers()` in the implementation constructor, `initializer` on init, no constructors with state, ERC-7201 storage, validate layouts on every upgrade, because uninitialised implementations and storage collisions are classic exploits.
10. Use signatures with EIP-712 domain separation, nonces and deadlines, verified with OZ `SignatureChecker` (ECDSA + ERC-1271) on chain and viem `publicClient.verifyMessage` (adds ERC-6492) off chain, because replay is otherwise trivial and smart-wallet users are locked out.
11. Handle rounding in favour of the protocol and defend ERC-4626 vaults against first-depositor inflation (virtual shares/decimals offset, dead shares), because rounding errors are exploitable at scale.
12. Emit events for every state change users or indexers rely on, because off-chain systems cannot see storage writes.
13. Test invariants, not only examples: fuzz with bounded inputs and run handler-based invariant tests, because exploits live in sequences no one wrote by hand.
14. Pin the compiler (`pragma solidity 0.8.x;` exact in deployable contracts) and record compiler settings with deployments, because verification and audits are tied to exact bytecode.
15. Verify source on the block explorer at deploy time and publish addresses per chain, because users and auditors must check what runs.

**Expert moves:**
- Exploit test first (malicious receiver, flash-loan price move, vault donation); keep it forever.
- Invariants over examples: solvency (`assets >= liabilities`), share price monotonic except fees, sum of balances == totalSupply; handler-based, `depth` >= 50 in a CI profile.
- Size the audit to value at risk; cap TVL at launch (deposit limits, pause guardian), raise in steps.
- Solana: validate owner, signer, seeds and relations of every account; keep Anchor 1.0's duplicate-mutable rejection; `overflow-checks = true`.
- Never hard-code gas amounts or "2^24 is forever": Glamsterdam (mainnet tentatively 2027-01-26) reprices state creation/access (EIP-8037/8038) and raises code size to 64 KiB (EIP-7954); check each target chain.

## Patterns
**Pull withdrawals with guard (Solidity 0.8.x, OZ 5).**
```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {SafeERC20, IERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

contract Escrow is ReentrancyGuard {
    using SafeERC20 for IERC20;
    IERC20 public immutable token;
    mapping(address => uint256) public owed;
    event Withdrawn(address indexed to, uint256 amount);
    constructor(IERC20 t) { token = t; }
    function withdraw() external nonReentrant {
        uint256 amt = owed[msg.sender];
        require(amt != 0, "nothing owed");
        owed[msg.sender] = 0;                       // effects before interaction
        token.safeTransfer(msg.sender, amt);
        emit Withdrawn(msg.sender, amt);
    }
}
```

**Upgradeable (UUPS) skeleton.**
```solidity
/// @custom:storage-location erc7201:example.main
struct MainStorage { uint256 total; }
contract VaultV1 is Initializable, UUPSUpgradeable, AccessControlUpgradeable {
    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor() { _disableInitializers(); }
    function initialize(address admin) external initializer {
        __AccessControl_init(); __UUPSUpgradeable_init();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
    }
    function _authorizeUpgrade(address) internal override onlyRole(DEFAULT_ADMIN_ROLE) {}
}
```
ERC-7201 slot: the EIP formula or the `erc7201` builtin (Solidity 0.8.35+); validate with the OZ Upgrades plugin before each upgrade.

**Fuzz and invariant test (Foundry).**
```solidity
function testFuzz_DepositWithdraw(uint96 amt) public {
    amt = uint96(bound(amt, 1, 1e24));
    vault.deposit(amt, address(this));
    vault.redeem(vault.balanceOf(address(this)), address(this), address(this));
    assertLe(token.balanceOf(address(vault)), 1); // rounding dust only
}
function invariant_SolventVault() public view {
    assertGe(token.balanceOf(address(vault)), vault.totalAssets());
}
```

**Frontend reads (viem 2).** `createPublicClient({ chain, transport: http(RPC_URL) }).readContract({ address, abi: erc20Abi, functionName: 'balanceOf', args: [user] })`; show amounts with `formatUnits(value, decimals)`, never as JS `number`.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Funds drained via repeated withdraw | Reentrancy (state updated after external call) | CEI + `nonReentrant`; test with a malicious receiver |
| Anyone calls `initialize` on the implementation | Missing `_disableInitializers()` | Disable in constructor; check both proxy and implementation |
| Storage corrupted after upgrade | Layout changed (inserted variable, changed type/order) | ERC-7201 namespaces, OZ layout validation, never reorder |
| Transfer of USDT-like token reverts or silently fails | Token returns no bool | `SafeERC20` |
| Accounting off with fee-on-transfer tokens | Assumed `amount` arrived | Measure balance before/after |
| Price manipulated in one block | Spot AMM price as oracle | TWAP/oracle with staleness and bounds |
| First depositor steals later deposits in vault | ERC-4626 inflation attack | Virtual shares / decimals offset, seed deposit |
| Signature reused on another chain/contract | No domain separator or nonce | EIP-712 with chainId and verifying contract, nonces, deadline |
| Function always runs out of gas | Unbounded loop; Fusaka per-tx cap 16,777,216 | Pagination, pull patterns |
| `onlyEOA` bypassed | EIP-7702 delegated EOA runs code | Remove EOA checks; design for contract callers |
| Explorer verification fails | Different compiler settings or flattened imports | Record settings; `forge verify-contract` with same profile |
| Key leaked from repo or CI log | `--private-key` or `.env` committed | Keystore/hardware wallet, secret scanning, rotate and move funds |
| Smart-wallet users cannot sign in | EOA-only `ecrecover`/util verify | ERC-1271 + ERC-6492 verification |
| EIP712 constructor reverts on OZ 5.7 | Name/version longer than 31 bytes | Shorten name/version strings |

## Security
- Code is adversarial-public (attackers read, simulate, flash-loan, use MEV); rate findings by value at risk.
- Pre-mainnet: `forge test` (unit, fuzz, invariant, fork), `slither .`, `aderyn`, coverage on critical paths, internal review against the SWC-style checklist in `solidity-security.md`, then an independent audit or contest; fix, re-test, re-review the diff.
- Launch: deploy with a hardware wallet or keystore, verify sources, transfer ownership/roles to multisig + timelock, set caps (deposit limits) and a pause guardian, monitor events and balances, and publish a bug bounty.
- EIP-7702 delegates, ERC-4337 accounts/paymasters and smart-wallet signatures: rules and traps in `account-abstraction.md`.
- Frontend: verify the chain id before signing, show human-readable EIP-712 data, never request unlimited approvals by default, protect against address poisoning (show full checksummed addresses).
- General web/API security stays in `../security/MODULE.md`.

## Performance
- Gas: `forge test --gas-report` and `forge snapshot --check` in CI; optimise after correctness.
- Cache storage reads in memory within a function; pack structs; use `immutable`/`constant`; custom errors over revert strings; `calldata` for external array params.
- Transient storage (`tstore`/`tload`, `transient` keyword) suits reentrancy locks within a transaction; 0.8.34 fixed a high-severity transient `delete` bug in the IR pipeline, so stay on the latest patch.
- Frontends: multicall batching, wagmi/TanStack Query caching, an indexer for history.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Build | `forge build --sizes` | compiles; contracts under 24,576 bytes runtime |
| Tests | `forge test -vvv` | PASS/FAIL |
| Fuzz/invariant depth | `forge test --match-test invariant -vvv` with `[invariant] runs`/`depth` raised in a CI profile | PASS/FAIL |
| Fork test | `forge test --fork-url $RPC_URL --fork-block-number <n>` | needs RPC, else `NOT_RUN(unavailable)` |
| Static analysis | `slither .` and `aderyn` (report.md) | no unreviewed high/medium |
| Gas diff | `forge snapshot --check` | no unexpected regressions |
| Lint/format | `forge fmt --check` and `forge lint` | PASS/FAIL |
| Bug fix | `node "${CLAUDE_SKILL_DIR}/kit/redgreen.mjs" --cmd "forge test"` | exploit test red before, green after |
| Frontend | `node "${CLAUDE_SKILL_DIR}/kit/smoke.mjs"` against a local `anvil` node | PASS/FAIL |
| Gate | `node "${CLAUDE_SKILL_DIR}/kit/gate.mjs"` | PASS/FAIL |
Never report "ready for mainnet": report what ran, what was not run, and that an independent audit is still required.

## Review checklist
- [ ] Every external/public state-changing function has the right access control.
- [ ] CEI order and reentrancy guards on functions with external calls.
- [ ] Token interactions use `SafeERC20` and balance deltas.
- [ ] No spot-price oracle; oracle staleness/bounds checked.
- [ ] No `tx.origin` auth or EOA-only assumptions.
- [ ] Loops bounded; pull payments.
- [ ] Upgradeable: initializers locked, ERC-7201 storage, layout validated.
- [ ] Signatures: EIP-712, nonce, deadline, chain id; ERC-1271 accepted.
- [ ] Events on all state changes; compiler pinned; settings recorded.
- [ ] Fuzz + invariant tests on core accounting; Slither/Aderyn findings triaged.
- [ ] Admin keys on multisig + timelock; pause and caps for launch.
- [ ] Independent audit scheduled before mainnet.

## Go deeper
- `solidity-security.md`: vulnerability classes with vulnerable/fixed code, ERC-4626, upgradeable rules, EIP-7702, Solidity 0.9 migration notes, pre-audit checklist.
- `foundry-testing.md`: unit, fuzz, invariant (handlers, ghost variables), fork tests, cheatcodes, config profiles, gas snapshots, deploy scripts and key management.
- `dapp-offchain-integration.md`: open for wallet discovery (EIP-6963), transaction lifecycle and replacement, finality and reorg-safe indexing, approvals/permits/Permit2, EIP-5792 batching, relayer nonces and keys, L2 traps.
- `account-abstraction.md`: open for ERC-4337 EntryPoint v0.7-v0.9, paymasters/factories and ERC-7562 rules, EIP-7702 delegates, ERC-1271/6492/7739 signature checks, P-256 passkeys.
- `solana-anchor.md`: open for Solana programs: accounts model, PDAs, compute/priority fees, 2026 cluster changes (Alpenglow, v1 transactions, rent cut), Anchor 1.0 migration traps, Sealevel vulnerability classes, Token-2022, Mollusk/LiteSVM/Surfpool tests, `@solana/kit` clients, upgrades.
- Siblings: `cryptography-engineering` (keys), `payments-commerce` (fiat).

## Sources
- https://soliditylang.org/blog/category/releases/
- https://github.com/OpenZeppelin/openzeppelin-contracts/releases
- https://docs.openzeppelin.com/upgrades-plugins/writing-upgradeable
- https://getfoundry.sh/guides/invariant-testing
- https://getfoundry.sh/guides/best-practices/key-management
- https://hardhat.org/docs/reference/hardhat-2-end-of-life
- https://ethereum.org/roadmap/pectra/7702.md
- https://ethereum.org/roadmap/fusaka.md
- https://www.anchor-lang.com/docs/updates/release-notes/1-0-0
- https://solana.com/docs/core/fees
- https://github.com/crytic/slither/releases
- https://github.com/ethereum/EIPs/blob/master/EIPS/eip-5792.md
- https://eips.ethereum.org/EIPS/eip-7773 ; https://ethereum.org/roadmap/glamsterdam.md ; https://solana.com/upgrades/alpenglow
- Versions: npm, PyPI, git tags (2026-12-21)
