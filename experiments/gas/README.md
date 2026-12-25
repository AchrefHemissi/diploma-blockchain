# Gas cost of issuing and revoking diplomas (README section 10.2)

Only `gasUsed` from real transaction receipts is recorded. Nothing is computed or estimated.

## Commands

```bash
npx hardhat run experiments/gas/measure.js                    # Hardhat network, full campaign (about 10 s)
npx hardhat run experiments/gas/measure.js --network clique   # short check on Clique (see below)
node experiments/gas/summarize.js                             # tables (results/summary.md, summary.json) and charts/
```

`measure.js` refuses to overwrite an existing `results/gas-<network>.csv`.

## Method

**Hardhat** (`results/gas-hardhat.csv`, one row per transaction: `network,tx_type,N,run,index,gasUsed,proof_len`). For N = 1, 10, 50, 100 and 10 runs, each case on a **new contract** with **new random 32-byte hashes**:

- *One by one*: N calls to `issue()` (total and per diploma), then `revoke()` of one diploma (the middle of the list).
- *Batch*: `issueBatch(root, N)` twice on the same contract. The **first** batch of a contract costs more (`batchCount` goes from 0 to 1) and is the one used in the main table (worst case); the second is recorded too. Trees come from `@openzeppelin/merkle-tree` (`StandardMerkleTree`, type `["bytes32"]`). One proof is checked with `verifyBatch` (it must answer Valid) and its length is recorded. `revokeFromBatch()` is then measured for that diploma.
- `revoke()` and `revokeFromBatch()` use the same reason, `"diploma withdrawn"`.

**Clique** (`results/gas-clique.csv`, one measurement): with the University RPC (not the filter), `ministry-admin` deployed a **separate test registry** and granted `ISSUER_ROLE` to `university-issuer`. `scripts/deploy.js` and `deployments/` were not used. The address is in `results/clique-test-registry.json` (`0x3cC24974665d2eC40fb784Cc21FD14E0970De585`). Cases: 1 `issue()`, 10 `issue()` one by one, one batch of 10 (the registry's first batch) and one batch of 100 (its second). The official contract of `deployments/clique.json` was only read: `batchCount()` was 0 before and after.

## Results

Hardhat network, mean ± standard deviation over 10 runs (gas used):

| N | One by one: total | One by one: per diploma | Batch (first): total | Batch (first): per diploma | Ratio one by one / batch |
|---:|---:|---:|---:|---:|---:|
| 1 | 48,399 ± 6 | 48,399.4 ± 5.8 | 93,525 ± 4 | 93,524.8 ± 3.8 | 0.52 |
| 10 | 484,013 ± 13 | 48,401.3 ± 1.3 | 93,526 ± 0 | 9,352.6 ± 0.0 | 5.18 |
| 50 | 2,420,083 ± 30 | 48,401.7 ± 0.6 | 93,525 ± 4 | 1,870.5 ± 0.1 | 25.88 |
| 100 | 4,840,146 ± 51 | 48,401.5 ± 0.5 | 93,524 ± 5 | 935.2 ± 0.1 | 51.75 |

Second batch, proof length and revocation of one diploma:

| N | Second batch: total | Proof (hashes) | `revoke()` | `revokeFromBatch()` | Difference |
|---:|---:|---:|---:|---:|---:|
| 1 | 76,425 ± 4 | 0.0 | 74,863 ± 6 | 78,183 ± 4 | +3,319 |
| 10 | 76,426 ± 0 | 3.5 | 74,865 ± 5 | 80,853 ± 404 | +5,988 |
| 50 | 76,426 ± 0 | 5.7 | 74,866 ± 4 | 82,527 ± 368 | +7,661 |
| 100 | 76,425 ± 4 | 6.6 | 74,863 ± 6 | 83,204 ± 394 | +8,340 |

Clique, one measurement against the Hardhat runs:

| Case | Clique | Hardhat mean | Hardhat min to max |
|---|---:|---:|---:|
| issue, 1 diploma | 48,403 | 48,399 | 48,391 to 48,403 |
| issue one by one, 10 diplomas (total) | 484,018 | 484,013 | 483,994 to 484,030 |
| issueBatch, 10 diplomas (first batch) | 93,526 | 93,526 | 93,526 to 93,526 |
| issueBatch, 100 diplomas (second batch) | 76,426 | 76,425 | 76,414 to 76,426 |

Charts (logarithmic vertical axis, because the batch line is unreadable on a linear one): `charts/gas-total.svg` and `charts/gas-per-diploma.svg`.

![Total gas](charts/gas-total.svg)
![Gas per diploma](charts/gas-per-diploma.svg)

Reading:

- One by one costs about 48,401 gas per diploma at every N, so the total grows with N.
- A batch costs about the same for N = 1 and N = 100 (the contract stores a root, the issuer, the date and the size), so the cost per diploma falls as 1/N. Among the tested sizes the batch is cheaper from N = 10; a batch of 1 costs more than a single `issue()`. Sizes between 1 and 10 were not measured.
- In return, each diploma needs its JSON proof (6.6 hashes on average at N = 100), and `revokeFromBatch()` costs more than `revoke()` (the difference grows from +3,319 to +8,340 gas), consistent with a longer proof; the two effects were not separated.
- `verify` and `verifyBatch` are `eth_call`s: no transaction, no gas to pay for the recruiter.
- The Clique values are inside the Hardhat range. Gas comes from the execution of the contract, not from the consensus: the official deployment used the same gas on PoW and Clique (1,678,120 and 54,097). Issuance itself was measured on Hardhat and Clique only.

## Limits

- One run per case on Clique, none on PoW. Hardhat uses an in-process network; Clique runs Geth 1.11.6.
- Variations of a few gas units come from the random hashes (a zero byte in the calldata costs less than a non-zero byte).
- One reason string (17 bytes); a longer reason costs more.
- Revocation measured for one diploma per N. The `revokeFromBatch()` spread comes with the proof length, which depends on the position in the tree.
- Not measured: building the tree, the JSON proof size, batches larger than 100, the price of gas in a currency, the admin functions.
