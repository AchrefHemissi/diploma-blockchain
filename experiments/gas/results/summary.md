## 1. Direct calls (the issuer calls the registry itself): gas used, Hardhat, mean ± standard deviation over 10 runs

| N | One by one: total | One by one: per diploma | Batch (first): total | Batch (first): per diploma | Batch (second): total | Ratio one by one / first batch | Proof length (hashes) |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 48,401 ± 5 | 48,401 ± 5.1 | 93,526 ± 0 | 93,526.0 ± 0.0 | 76,424 ± 5 | 0.52 | 0.0 |
| 10 | 484,017 ± 12 | 48,402 ± 1.2 | 93,525 ± 4 | 9,352.5 ± 0.4 | 76,425 ± 4 | 5.18 | 3.4 |
| 50 | 2,420,072 ± 30 | 48,401 ± 0.6 | 93,524 ± 5 | 1,870.5 ± 0.1 | 76,425 ± 4 | 25.88 | 6.0 |
| 100 | 4,840,142 ± 43 | 48,401 ± 0.4 | 93,525 ± 4 | 935.2 ± 0.0 | 76,424 ± 5 | 51.75 | 6.4 |

Smallest tested N where the first batch is cheaper than issuing one by one: 10. For the second batch: 10.

## 2. Through the University multisig (one proposal per call): gas used, mean ± standard deviation over 10 runs

`propose` = owner 1 creates the proposal (its first approval). `approve` = owner 2 approves, which also runs the call. Total = propose + approve. One by one = N proposals.

| N | One by one: total | per diploma | of which propose | of which approve | Batch (first): total | propose | approve | Batch (second): total |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 254,148 ± 5 | 254,147.6 ± 5.1 | 149,280.6 | 104,867.0 | 323,968 ± 4 | 171,875 | 152,093 | 306,869 ± 0 |
| 10 | 2,541,475 ± 36 | 254,147.5 ± 3.6 | 149,280.5 | 104,867.0 | 323,968 ± 4 | 171,875 | 152,093 | 306,867 ± 8 |
| 50 | 12,707,420 ± 24 | 254,148.4 ± 0.5 | 149,281.4 | 104,867.0 | 323,967 ± 5 | 171,874 | 152,093 | 306,868 ± 4 |
| 100 | 25,414,731 ± 396 | 254,147.3 ± 4.0 | 149,280.3 | 104,867.0 | 323,967 ± 5 | 171,874 | 152,093 | 306,865 ± 6 |

Smallest tested N where the first batch is cheaper than issuing one by one, through the multisig: 10. For the second batch: 10.
("per diploma", "propose" and "approve" in the one-by-one columns are per diploma, i.e. divided by N.)

## 3. Extra cost of the multisig (through the multisig minus direct), mean of 10 runs

| N | One by one, total | Extra | Factor | First batch, total | Extra | Factor | Second batch, total | Extra | Factor |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 254,148 | +205,747 | 5.25x | 323,968 | +230,442 | 3.46x | 306,869 | +230,445 | 4.02x |
| 10 | 2,541,475 | +2,057,458 | 5.25x | 323,968 | +230,443 | 3.46x | 306,867 | +230,442 | 4.02x |
| 50 | 12,707,420 | +10,287,348 | 5.25x | 323,967 | +230,443 | 3.46x | 306,868 | +230,443 | 4.02x |
| 100 | 25,414,731 | +20,574,590 | 5.25x | 323,967 | +230,442 | 3.46x | 306,865 | +230,442 | 4.02x |

## 4. Revocation of one diploma (reason "withdrawn"), mean ± standard deviation over 10 runs

| N | `revoke()` direct | `revokeFromBatch()` direct | Difference | `revoke()` multisig (propose + approve) | `revokeFromBatch()` multisig (propose + approve) | Extra for `revoke()` | Extra for `revokeFromBatch()` |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 75,151 ± 5.1 | 78,402 ± 3.8 | +3,251 | 334,876 ± 5.1 (197,256 + 137,620) | 392,105 ± 5.1 (245,124 + 146,981) | +259,725 | +313,703 |
| 10 | 75,151 ± 7.6 | 80,995 ± 399.4 | +5,844 | 334,877 ± 3.8 (197,257 + 137,620) | 495,802 ± 12,267.4 (340,833 + 154,969) | +259,726 | +414,807 |
| 50 | 75,151 ± 5.1 | 82,974 ± 7.0 | +7,823 | 334,877 ± 3.8 (197,257 + 137,620) | 554,184 ± 13,104.9 (393,648 + 160,536) | +259,726 | +471,210 |
| 100 | 75,153 ± 0.0 | 83,277 ± 393.2 | +8,124 | 334,874 ± 5.8 (197,254 + 137,620) | 582,111 ± 12,265.5 (418,914 + 163,198) | +259,721 | +498,834 |

## 5. Version 3, direct calls, against version 2 (results/v2), mean of 10 runs

Version 2 used the reason "diploma withdrawn" (17 bytes), version 3 uses "withdrawn" (9 bytes) and checks it against four codes.

| N | issue one by one, per diploma: v2 | v3 | Difference | first batch: v2 | v3 | Difference | revoke: v2 | v3 | Difference | revokeFromBatch: v2 | v3 | Difference |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 48,399.4 | 48,400.6 | +1.2 | 93,524.8 | 93,526.0 | +1.2 | 74,863.4 | 75,150.6 | +287.2 | 78,182.8 | 78,401.8 | +219.0 |
| 10 | 48,401.3 | 48,401.7 | +0.4 | 93,526.0 | 93,524.8 | -1.2 | 74,864.6 | 75,150.6 | +286.0 | 80,852.6 | 80,994.5 | +141.9 |
| 50 | 48,401.7 | 48,401.4 | -0.2 | 93,524.8 | 93,523.6 | -1.2 | 74,865.8 | 75,150.6 | +284.8 | 82,526.6 | 82,973.8 | +447.2 |
| 100 | 48,401.5 | 48,401.4 | -0.0 | 93,523.6 | 93,524.8 | +1.2 | 74,863.4 | 75,153.0 | +289.6 | 83,203.8 | 83,277.0 | +73.2 |

## 6. Clique check (one measurement, separate test contracts, through a multisig) against the Hardhat multisig runs

| Case | propose | approve | Total on Clique | Hardhat mean | Hardhat min to max | Difference | Inside the Hardhat range |
|---|---:|---:|---:|---:|---:|---:|---|
| issue, 1 diploma | 149,283 | 104,867 | 254,150 | 254,148 | 254,138 to 254,150 | +0.00 % | yes |
| issueBatch, 10 diplomas (first batch) | 171,876 | 152,093 | 323,969 | 323,968 | 323,957 to 323,969 | +0.00 % | yes |
| issueBatch, 100 diplomas (second batch) | 171,876 | 134,993 | 306,869 | 306,865 | 306,857 to 306,869 | +0.00 % | yes |
