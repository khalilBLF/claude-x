# Dapp frontends, transactions and off-chain integration

> Read when: connecting wallets (wagmi/viem), sending and tracking transactions, approvals/permits/Permit2, batching calls (EIP-5792), backend relayers or bots that sign, indexing events, reorgs and finality, or multichain/L2 differences. Contracts themselves: `solidity-security.md`. Facts verified 2026-12-19; own words.

Most money lost around audited contracts is lost here: a UI that signs what the user cannot read, a bot that reuses a nonce, an indexer that credits a reorged deposit.

## Wallet connection
- Discover wallets with EIP-6963 (Final): the dapp dispatches `eip6963:requestProvider`, each wallet answers `eip6963:announceProvider` with `{ info: { uuid, name, icon, rdns }, provider }`. wagmi does this for you; do not reach for `window.ethereum`, which several extensions fight over. `rdns` is self-attested: never use it for feature detection or trust.
- Errors you must handle by code (EIP-1193): `4001` user rejected (not an error to report), `4100` unauthorized, `4900`/`4901` disconnected. Switching to an unknown chain often fails with `4902`: offer "add network".
- Read the connected chain id before every write and after every `chainChanged`; a user can switch networks between your simulate and your send.
- Mobile users arrive through WalletConnect deep links: test the round trip (app -> wallet -> back) on a phone, not only the desktop extension.

## Transaction lifecycle
| Step | Do | Common bug |
|---|---|---|
| Prepare | `simulateContract` with the connected account, then `writeContract(request)` | sending blind: user pays gas for a revert |
| Errors | decode custom errors from the ABI into user text | showing "execution reverted" |
| Submitted | show the hash and explorer link at once; persist pending hashes so a reload resumes tracking | spinner with no hash, lost on refresh |
| Mined | `waitForTransactionReceipt`, then check `receipt.status === 'success'` | treating a mined revert as success |
| Replaced | handle `onReplaced` (`reason`: `replaced`, `repriced`, `cancelled`); a sped-up tx has a new hash | waiting forever on the old hash |
| Settled | wait for the confirmation depth the value needs (below) | crediting at 1 confirmation |
viem `waitForTransactionReceipt` defaults: `confirmations: 1`, `timeout: 180_000` ms, `retryCount: 6`; pass `replacement` ({from, nonce}) to detect a replacement mined before the wait started, and an `AbortSignal` to stop waiting (it stops the wait, not the transaction).

## Confirmations and finality
- Ethereum JSON-RPC block tags: `latest` (can reorg), `safe`, `finalized`. Finality takes about two epochs (roughly 13 minutes). Read balances that decide money (deposits, payouts) at `finalized`, or at a confirmation depth you chose for the value at risk.
- Rollups: the sequencer's soft confirmation is fast; L1 finality of the batch comes later. Withdrawals from optimistic rollups to L1 wait out the challenge period (about 7 days on the standard OP Stack and Arbitrum setups): design UX and liquidity around it.
- Index with reorgs in mind: store `blockNumber` and `blockHash` per event, key rows by `(chainId, txHash, logIndex)`, and on a reorg (subscription logs with `removed: true`, or a parent-hash mismatch while backfilling) delete and re-read the affected range. Upserts must be idempotent.

## Approvals, permits, Permit2
- Default to exact-amount approvals; unlimited approval is an explicit user choice with a visible revoke path. An unlimited approval to a later-exploited contract drains wallets years later.
- EIP-2612 `permit` (token supports it) and Permit2 turn approvals into signatures. Permit2 has two parts: SignatureTransfer (a one-time signed transfer with unordered nonces, valid only for that transaction) and AllowanceTransfer (amount + expiry allowances). The user still approves the Permit2 contract once per token.
- Signatures move money too: show EIP-712 typed data readably (spender, amount, deadline, chain), never request `eth_sign` of an opaque hash, and keep deadlines short. Most wallet-drainer phishing is a permit signature, not a transaction.
- On your backend, verify permits with the same domain (chainId, verifying contract) your contract uses; a mismatch shows up as "invalid signature" only on one chain.

## Batching with EIP-5792 (Final)
- Methods: `wallet_getCapabilities`, `wallet_sendCalls`, `wallet_getCallsStatus`, `wallet_showCallsStatus`; viem exposes them as `getCapabilities`, `sendCalls`, `getCallsStatus`.
- `atomicRequired: true` demands all-or-nothing, contiguous execution; check the `atomic` capability first (`supported`, `ready` = can upgrade after user approval, `unsupported`).
- Status codes: `100` pending, `200` confirmed, `400` failed off-chain (not retried), `500` fully reverted, `600` partially reverted. Treat 600 as a state your UI must explain (approve went through, swap did not).
- Fallback for wallets without it: sequential transactions with a resumable step list (approve done? skip it).

## Backend signers, relayers and bots
- Nonces: one signer per key per process, or a nonce manager. viem: `privateKeyToAccount(key, { nonceManager })` (or `createNonceManager({ source: jsonRpc() })`) assigns sequential nonces to concurrent sends. A failed send does not prove the nonce is unused (the node may have accepted it before a timeout): check the pending nonce before reusing one.
- Several instances signing with one key will collide; give each worker its own key or put a single queue in front of the signer.
- Stuck transaction: resend the same nonce with higher `maxFeePerGas` and `maxPriorityFeePerGas` (nodes require a minimum bump, 10% by default in geth) or a zero-value self-transfer to cancel.
- Keys: a KMS/HSM-backed signer or a keystore, never a raw key in env or CI logs (see the cli-private-key-flag probe); a hot wallet holds only what the bot needs for a day; alert on balance drops and on unexpected destinations.
- Estimate gas and add margin; remember the Fusaka per-transaction cap of 2^24 gas when batching in one transaction.

## Reading chain data
- Batch reads with multicall (viem `multicall`) and cache with TanStack Query (wagmi does). One RPC call per token per row melts free tiers.
- Use `fallback([http(primary), http(secondary)])` transports; RPC providers rate-limit and occasionally return stale blocks.
- `getLogs` ranges are capped differently by each provider: page by block range, checkpoint the last fully processed block, and resume. For history and search use an indexer, not the browser.
- Live events (`watchContractEvent`) drop during disconnects: on reconnect, backfill from the checkpoint.
- Keep `chainId` on every stored address, tx and event; the same address can mean different contracts on different chains.

## L2 and multichain traps
- Arbitrum: `block.number` in a contract returns an approximation of the L1 block number; use `ArbSys(address(100)).arbBlockNumber()` for L2 blocks. Do not build per-block logic on L1 assumptions.
- OP Stack chains add an L1 data fee to L2 execution; `gasPrice * gasLimit` underestimates cost. Use the chain's fee estimator (viem's OP Stack extension) when showing fees.
- Oracles on L2: also check the sequencer uptime feed and a grace period after it restarts.
- Set `evm_version` per chain; check opcode support before deploying the same bytecode everywhere.
- Contract addresses: deploy with CREATE2 when you want the same address everywhere; otherwise keep a per-chain address map in code, generated from deploy artifacts.

## Symptom -> first three checks
| Symptom | Check first |
|---|---|
| "Transaction succeeded" but nothing changed | `receipt.status`?; simulated with the right account and chain?; tx replaced (new hash)? |
| Users lose funds after signing "a message" | permit/Permit2 typed data shown?; spender verified?; any `eth_sign` path? |
| Bot txs stuck or "nonce too low" | two workers on one key?; nonce reused after a timeout?; fee bump below node minimum? |
| Indexer balances drift | reorg handling (`removed` logs, block hash)?; duplicate rows without unique (chainId, txHash, logIndex)?; gaps after reconnect? |
| Works on testnet, fails on an L2 | `block.number` semantics?; L1 data fee not budgeted?; unsupported opcode for `evm_version`? |
| Wallet popup shows wrong network | chain id checked before write?; `chainChanged` handled?; wagmi config lists the chain? |
| Batch partly executed | EIP-5792 status 600?; `atomicRequired` set?; capability was `unsupported`? |

## Sources
- https://eips.ethereum.org/EIPS/eip-6963
- https://github.com/ethereum/EIPs/blob/master/EIPS/eip-5792.md
- https://viem.sh/docs/actions/public/waitForTransactionReceipt
- https://viem.sh/docs/accounts/local/createNonceManager
- https://raw.githubusercontent.com/Uniswap/permit2/main/README.md (facts only)
