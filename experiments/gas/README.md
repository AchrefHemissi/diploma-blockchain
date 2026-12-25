# Gas cost of issuing and revoking diplomas, version 3 (README section 10.2)

Only `gasUsed` from real transaction receipts is recorded. Nothing is computed or estimated.

## Commands

```bash
npx hardhat run experiments/gas/measure.js                    # Hardhat network, full campaign (about 15 s)
npx hardhat run experiments/gas/measure.js --network clique   # short check on Clique (see below), network must run
node experiments/gas/summarize.js                             # tables (results/summary.md, summary.json) and charts/
```

`measure.js` refuses to overwrite an existing `results/gas-<network>.csv`. The version 2 results (old contract, direct calls, reason "diploma withdrawn") are kept as they were in `results/v2/` (csv, summary, charts, test registry). The version 2 scripts are in the Git history.

## Method

**Hardhat** (`results/gas-hardhat.csv`, one row per transaction: `network,mode,tx_type,step,N,run,index,gasUsed,proof_len`). For N = 1, 10, 50, 100 and 10 runs, each case on **new contracts** with **new random 32-byte hashes**, in two modes:

- **direct**: the issuer account calls the registry itself (`step = tx`). Comparable with version 2.
- **multisig**: the same calls through the University multisig (2 of 3). Every call is one proposal: `propose` by owner 1 (`step = propose`), then `approve` by owner 2 (`step = approve`), which also runs the call. The total of a call is `propose + approve`. The registry admin is a plain account here (setup only, not measured).

Cases, in both modes:

- *One by one*: N calls to `issue()` (total and per diploma; through the multisig, **N proposals**), then `revoke()` of one diploma (the middle of the list).
- *Batch*: `issueBatch(root, N)` twice on the same contract. The **first** batch of a contract costs more (`batchCount` goes from 0 to 1) and is the one used in the main table (worst case); the second is recorded too. Trees come from `@openzeppelin/merkle-tree` (`StandardMerkleTree`, type `["bytes32"]`). One proof is checked with `verifyBatch` (it must answer Valid, with the expected issuer) and its length is recorded. `revokeFromBatch()` is then measured for that diploma.
- `revoke()` and `revokeFromBatch()` use the same reason, `"withdrawn"` (one of the four codes of version 3).
- **Warm-up:** the very first proposal of a multisig also starts its proposal counter (0 to 1), which costs about 17,000 gas more than every later one. Each new multisig therefore first runs one proposal `issue(random hash)`, recorded as `tx_type = warmup` in the csv and left out of the tables, so that the measured proposals are the usual ones. A first run without this warm-up was discarded (its Clique batch of 10 was 5 % under the Hardhat values because it was not the multisig's first proposal there).

**Clique** (`results/gas-clique.csv`, one measurement): with the University RPC (not the filter), `ministry-admin` deployed **separate test contracts**: a multisig with `university-issuer`, `university-2` and `university-3` as owners, and a registry whose `ISSUER_ROLE` holder is that multisig. `scripts/deploy.js` and `deployments/` were not used. The addresses are in `results/clique-test-contracts.json`. After one warm-up proposal, the cases are: 1 `issue()`, one batch of 10 (the registry's first batch) and one batch of 100 (its second), all through the multisig. The official registry of `deployments/clique.json` was only read: `batchCount()` was 0 before and after.

## Results

### Direct calls (the issuer calls the registry itself): gas used, Hardhat, mean ± standard deviation over 10 runs

| N | One by one: total | One by one: per diploma | Batch (first): total | Batch (first): per diploma | Batch (second): total | Ratio one by one / first batch | Proof length (hashes) |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 48,401 ± 5 | 48,401 ± 5.1 | 93,526 ± 0 | 93,526.0 ± 0.0 | 76,424 ± 5 | 0.52 | 0.0 |
| 10 | 484,017 ± 12 | 48,402 ± 1.2 | 93,525 ± 4 | 9,352.5 ± 0.4 | 76,425 ± 4 | 5.18 | 3.4 |
| 50 | 2,420,072 ± 30 | 48,401 ± 0.6 | 93,524 ± 5 | 1,870.5 ± 0.1 | 76,425 ± 4 | 25.88 | 6.0 |
| 100 | 4,840,142 ± 43 | 48,401 ± 0.4 | 93,525 ± 4 | 935.2 ± 0.0 | 76,424 ± 5 | 51.75 | 6.4 |

Smallest tested N where the first batch is cheaper than issuing one by one: 10. For the second batch: 10.

### Through the University multisig (one proposal per call): gas used, mean ± standard deviation over 10 runs

`propose` = owner 1 creates the proposal (its first approval). `approve` = owner 2 approves, which also runs the call. Total = propose + approve. One by one = N proposals.

| N | One by one: total | per diploma | of which propose | of which approve | Batch (first): total | propose | approve | Batch (second): total |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 254,148 ± 5 | 254,147.6 ± 5.1 | 149,280.6 | 104,867.0 | 323,968 ± 4 | 171,875 | 152,093 | 306,869 ± 0 |
| 10 | 2,541,475 ± 36 | 254,147.5 ± 3.6 | 149,280.5 | 104,867.0 | 323,968 ± 4 | 171,875 | 152,093 | 306,867 ± 8 |
| 50 | 12,707,420 ± 24 | 254,148.4 ± 0.5 | 149,281.4 | 104,867.0 | 323,967 ± 5 | 171,874 | 152,093 | 306,868 ± 4 |
| 100 | 25,414,731 ± 396 | 254,147.3 ± 4.0 | 149,280.3 | 104,867.0 | 323,967 ± 5 | 171,874 | 152,093 | 306,865 ± 6 |

Smallest tested N where the first batch is cheaper than issuing one by one, through the multisig: 10. For the second batch: 10.
("per diploma", "propose" and "approve" in the one-by-one columns are per diploma, i.e. divided by N.)

### Extra cost of the multisig (through the multisig minus direct), mean of 10 runs

| N | One by one, total | Extra | Factor | First batch, total | Extra | Factor | Second batch, total | Extra | Factor |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 254,148 | +205,747 | 5.25x | 323,968 | +230,442 | 3.46x | 306,869 | +230,445 | 4.02x |
| 10 | 2,541,475 | +2,057,458 | 5.25x | 323,968 | +230,443 | 3.46x | 306,867 | +230,442 | 4.02x |
| 50 | 12,707,420 | +10,287,348 | 5.25x | 323,967 | +230,443 | 3.46x | 306,868 | +230,443 | 4.02x |
| 100 | 25,414,731 | +20,574,590 | 5.25x | 323,967 | +230,442 | 3.46x | 306,865 | +230,442 | 4.02x |

### Revocation of one diploma (reason "withdrawn"), mean ± standard deviation over 10 runs

| N | `revoke()` direct | `revokeFromBatch()` direct | Difference | `revoke()` multisig (propose + approve) | `revokeFromBatch()` multisig (propose + approve) | Extra for `revoke()` | Extra for `revokeFromBatch()` |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 75,151 ± 5.1 | 78,402 ± 3.8 | +3,251 | 334,876 ± 5.1 (197,256 + 137,620) | 392,105 ± 5.1 (245,124 + 146,981) | +259,725 | +313,703 |
| 10 | 75,151 ± 7.6 | 80,995 ± 399.4 | +5,844 | 334,877 ± 3.8 (197,257 + 137,620) | 495,802 ± 12,267.4 (340,833 + 154,969) | +259,726 | +414,807 |
| 50 | 75,151 ± 5.1 | 82,974 ± 7.0 | +7,823 | 334,877 ± 3.8 (197,257 + 137,620) | 554,184 ± 13,104.9 (393,648 + 160,536) | +259,726 | +471,210 |
| 100 | 75,153 ± 0.0 | 83,277 ± 393.2 | +8,124 | 334,874 ± 5.8 (197,254 + 137,620) | 582,111 ± 12,265.5 (418,914 + 163,198) | +259,721 | +498,834 |

### Version 3, direct calls, against version 2 (results/v2), mean of 10 runs

Version 2 used the reason "diploma withdrawn" (17 bytes), version 3 uses "withdrawn" (9 bytes) and checks it against four codes.

| N | issue one by one, per diploma: v2 | v3 | Difference | first batch: v2 | v3 | Difference | revoke: v2 | v3 | Difference | revokeFromBatch: v2 | v3 | Difference |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 48,399.4 | 48,400.6 | +1.2 | 93,524.8 | 93,526.0 | +1.2 | 74,863.4 | 75,150.6 | +287.2 | 78,182.8 | 78,401.8 | +219.0 |
| 10 | 48,401.3 | 48,401.7 | +0.4 | 93,526.0 | 93,524.8 | -1.2 | 74,864.6 | 75,150.6 | +286.0 | 80,852.6 | 80,994.5 | +141.9 |
| 50 | 48,401.7 | 48,401.4 | -0.2 | 93,524.8 | 93,523.6 | -1.2 | 74,865.8 | 75,150.6 | +284.8 | 82,526.6 | 82,973.8 | +447.2 |
| 100 | 48,401.5 | 48,401.4 | -0.0 | 93,523.6 | 93,524.8 | +1.2 | 74,863.4 | 75,153.0 | +289.6 | 83,203.8 | 83,277.0 | +73.2 |

### Clique check (one measurement, separate test contracts, through a multisig) against the Hardhat multisig runs

| Case | propose | approve | Total on Clique | Hardhat mean | Hardhat min to max | Difference | Inside the Hardhat range |
|---|---:|---:|---:|---:|---:|---:|---|
| issue, 1 diploma | 149,283 | 104,867 | 254,150 | 254,148 | 254,138 to 254,150 | +0.00 % | yes |
| issueBatch, 10 diplomas (first batch) | 171,876 | 152,093 | 323,969 | 323,968 | 323,957 to 323,969 | +0.00 % | yes |
| issueBatch, 100 diplomas (second batch) | 171,876 | 134,993 | 306,869 | 306,865 | 306,857 to 306,869 | +0.00 % | yes |

Charts (logarithmic vertical axis, because the batch lines are unreadable on a linear one; solid = direct, dashed = through the multisig): `charts/gas-total.svg` and `charts/gas-per-diploma.svg`.

![Total gas](charts/gas-total.svg)
![Gas per diploma](charts/gas-per-diploma.svg)

Reading:

- **Direct calls are unchanged from version 2 for issuing.** About 48,401 gas per diploma one by one, about 93,525 gas per batch whatever N. A revocation costs about 288 gas more (the check of the reason).
- **The multisig costs about 5.25 times more per diploma one by one** (254,148 against 48,401 gas): `propose` stores the call data (149,281) and `approve` runs the call (104,867). It is the price of "one key alone can do nothing".
- **A batch costs a fixed extra of about 230,000 gas (first and second batch alike)** whatever N, because it is one proposal; so batches are even more worthwhile through the multisig. Among the tested sizes the batch is cheaper from N = 10 in both modes; a batch of 1 costs more than a single `issue()`. Sizes between 1 and 10 were not measured.
- **Revocation through the multisig** costs about 260,000 gas more than directly for `revoke()`, and more for `revokeFromBatch()`, because the Merkle proof is part of the stored call data: the extra grows with the proof length (314,000 at N = 1, about 499,000 at N = 100). The two effects (longer calldata and longer proof check) were not separated.
- `verify` and `verifyBatch` are `eth_call`s: no transaction, no gas to pay for the recruiter, with or without the multisig.
- **Clique values are inside the Hardhat range** for the three cases. Gas comes from the execution of the contracts, not from the consensus: the deployment used the same gas on PoW and Clique (multisig 1,031,883 each, registry 1,884,596). Issuance itself was measured on Hardhat and Clique only.

## Limits

- One run per case on Clique, none on PoW. Hardhat uses an in-process network; Clique runs Geth 1.11.6.
- The multisig numbers are for a **steady-state** proposal (not the very first of a multisig, +17,000 gas) with 2 approvals; a third approval, or a proposal that is cancelled and approved again, costs extra and was not measured.
- Variations of a few gas units come from the random hashes (a zero byte in the calldata costs less than a non-zero byte). The spread of `revokeFromBatch()` comes with the proof length, which depends on the position in the tree.
- One reason string ("withdrawn", 9 bytes); a longer one is not accepted any more.
- Revocation measured for one diploma per N.
- Not measured: building the tree, the JSON proof size, batches larger than 100, the price of gas in a currency, `markIssuerCompromised`, `replaceOwner` and the other admin functions.
