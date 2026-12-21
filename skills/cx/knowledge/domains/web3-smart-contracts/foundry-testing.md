# Foundry testing and deployment

> Read when: writing or running Foundry tests (unit, fuzz, invariant, fork), tuning `foundry.toml`, measuring gas, or writing deploy scripts with safe key handling.

Facts verified 2026-12-21 against getfoundry.sh and its changelog (facts only, own words). Release line: v1.11.0 tagged 2026-12-17 (notes not yet published when checked); v1.10.0 (2026-11-19) changed gas numbers (regenerate `forge snapshot` baselines), scoped dependency remappings to their dependency, runs only `src`/`test`/`script` suites by default and fails `--deny warnings` builds on ERC-7201 lints; v1.10.1 (2026-11-26) changed `vm.bound` output, so a seeded fuzz failure from 1.10.0 may not replay. Check `forge --version`; flags change between minors.

## Layout and config
```toml
# foundry.toml
[profile.default]
src = "src"
test = "test"
libs = ["lib"]
solc = "0.8.30"            # pin; match the pragma you deploy
evm_version = "prague"     # set explicitly for the target chain
optimizer = true
optimizer_runs = 200

[fuzz]
runs = 1000
# seed = "0x1"             # set for reproducible CI runs

[invariant]
runs = 256
depth = 128
fail_on_revert = false
shrink_run_limit = 5000

[profile.ci.fuzz]
runs = 10000
[profile.ci.invariant]
runs = 1000
depth = 256
```
Run a profile with `FOUNDRY_PROFILE=ci forge test`.

## Unit tests
```solidity
import {Test} from "forge-std/Test.sol";
contract EscrowTest is Test {
    Escrow esc; MockERC20 token; address alice = makeAddr("alice");
    function setUp() public { token = new MockERC20(); esc = new Escrow(token); }
    function test_RevertWhen_NothingOwed() public {
        vm.prank(alice);
        vm.expectRevert(bytes("nothing owed"));
        esc.withdraw();
    }
    function test_EmitsWithdrawn() public {
        _credit(alice, 100);
        vm.expectEmit(true, false, false, true);
        emit Escrow.Withdrawn(alice, 100);
        vm.prank(alice); esc.withdraw();
    }
}
```
Useful cheatcodes: `vm.prank`/`startPrank`, `vm.deal`, `deal(token, who, amt)`, `vm.warp`, `vm.roll`, `vm.expectRevert`, `vm.expectEmit`, `vm.mockCall`, `vm.sign`, `makeAddr`, `vm.snapshotState`/`revertToState` (check names in your version).

## Fuzz tests
- Any test with parameters is fuzzed. Constrain inputs with `bound(x, min, max)` rather than `vm.assume`, because `assume` discards runs and can exhaust the rejection limit.
- Assert properties, not fixed outputs: round trips, monotonicity, conservation (sum before == sum after), rounding direction.
- Re-run a failure with the printed counterexample; keep it as a regression unit test.

## Invariant tests
Invariant tests call random sequences of functions on target contracts and check `invariant_*` functions after each call.

```solidity
contract Handler is Test {
    Vault vault; MockERC20 token; uint256 public ghostDeposited; address[] actors;
    constructor(Vault v, MockERC20 t) { vault = v; token = t; actors.push(makeAddr("a")); actors.push(makeAddr("b")); }
    function deposit(uint256 actorSeed, uint256 amt) external {
        address a = actors[bound(actorSeed, 0, actors.length - 1)];
        amt = bound(amt, 1, 1e24);
        deal(address(token), a, amt);
        vm.startPrank(a); token.approve(address(vault), amt); vault.deposit(amt, a); vm.stopPrank();
        ghostDeposited += amt;
    }
    function withdrawAll(uint256 actorSeed) external {
        address a = actors[bound(actorSeed, 0, actors.length - 1)];
        uint256 s = vault.balanceOf(a); if (s == 0) return;
        vm.prank(a); uint256 out = vault.redeem(s, a, a);
        ghostDeposited -= out > ghostDeposited ? ghostDeposited : out;
    }
}
contract VaultInvariants is Test {
    Vault vault; MockERC20 token; Handler h;
    function setUp() public {
        token = new MockERC20(); vault = new Vault(token); h = new Handler(vault, token);
        targetContract(address(h));                       // only the handler is called
    }
    function invariant_Solvent() public view { assertGe(token.balanceOf(address(vault)), vault.totalAssets()); }
    function invariant_NoFreeMoney() public view { assertLe(vault.totalAssets(), h.ghostDeposited() + 1); }
    function afterInvariant() public { /* optional end-of-run checks, e.g. everyone can withdraw */ }
}
```
- Handlers keep calls realistic (valid actors, bounded amounts, approvals) and track ghost variables for expected totals.
- Narrow targets with `targetContract`, `targetSelector`, `excludeSelector`, `targetSender`.
- `fail_on_revert = false` lets handlers revert harmlessly; set it `true` once handlers are tight so unexpected reverts surface.
- Newer options (from v1.6): `check_interval` (check invariants every N calls), `max_time_delay` (random warps between calls), and `call_override` to simulate ETH reentrancy; confirm availability with your version's docs.

## Fork tests
```bash
forge test --fork-url "$RPC_URL" --fork-block-number 21000000 --match-contract ForkTest
```
- Pin a block number so results are reproducible and cached.
- Use real token addresses and oracles; `deal` balances; simulate price manipulation and oracle staleness.
- RPC URLs go in environment variables or `[rpc_endpoints]` referencing env vars, never hard-coded with API keys.

## Gas and size
- `forge test --gas-report` for per-function gas; `forge snapshot` to write `.gas-snapshot`, `forge snapshot --check` in CI to catch regressions.
- `forge build --sizes`: runtime bytecode must stay under 24,576 bytes (EIP-170).
- `forge coverage` for line/branch coverage (`--ir-minimum` if stack-too-deep); coverage is a gap finder, not a safety proof.

## Lint, format, static analysis
- `forge fmt --check` and `forge lint` (added in the v1.x line) in CI.
- Slither (0.11.x): `slither .` in the project root; triage with `--triage-mode` or a config that records accepted findings.
- Aderyn: install via `cyfrinup`, Homebrew or `npm i -g @cyfrin/aderyn`; run `aderyn` in the project root; it writes `report.md` (JSON and SARIF also available).

## Deploy scripts
```solidity
import {Script} from "forge-std/Script.sol";
contract Deploy is Script {
    function run() external returns (Escrow esc) {
        vm.startBroadcast();               // signer comes from CLI flags, not code
        esc = new Escrow(IERC20(vm.envAddress("TOKEN")));
        vm.stopBroadcast();
    }
}
```
```bash
cast wallet import deployer --interactive              # once; stores an encrypted keystore
forge script script/Deploy.s.sol --rpc-url sepolia --account deployer --broadcast --verify
forge script script/Deploy.s.sol --rpc-url mainnet --ledger --broadcast --verify   # mainnet: hardware wallet
```
- Avoid `--private-key` on the command line: it lands in shell history and process lists.
- Anvil's default accounts and keys are public: use them only on local nodes.
- Keep `.env` in `.gitignore`; never put a mainnet key there.
- Dry-run every script without `--broadcast` against a fork first; read the transaction list it prints.
- After deploy: transfer ownership/roles to the multisig in the same script or immediately after, record addresses and the commit hash, verify sources (`--verify` or `forge verify-contract`).

## CI sketch
```bash
forge fmt --check
forge build --sizes
FOUNDRY_PROFILE=ci forge test -vvv
forge snapshot --check
slither . || true        # fail on new high/medium via config, not blindly
```
Pair with the skill kit: `node "${CLAUDE_SKILL_DIR}/kit/redgreen.mjs" --cmd "forge test --match-test test_Exploit"` to prove a fix with a failing exploit test first, then `node "${CLAUDE_SKILL_DIR}/kit/gate.mjs"`.

Sources: https://getfoundry.sh/changelog , https://getfoundry.sh/guides/invariant-testing , https://getfoundry.sh/config/testing , https://getfoundry.sh/guides/best-practices/key-management , https://github.com/Cyfrin/aderyn , https://github.com/crytic/slither/releases
