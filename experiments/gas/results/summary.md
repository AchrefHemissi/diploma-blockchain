## Gas used, Hardhat network, mean ± standard deviation over 10 runs (new contract and new random hashes per run)

| N | One by one: total | One by one: per diploma | Batch (first): total | Batch (first): per diploma | Batch (second): total | Ratio one by one / first batch | Proof length (hashes) |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 48,399 ± 6 | 48,399 ± 5.8 | 93,525 ± 4 | 93,524.8 ± 3.8 | 76,425 ± 4 | 0.52 | 0.0 |
| 10 | 484,013 ± 13 | 48,401 ± 1.3 | 93,526 ± 0 | 9,352.6 ± 0.0 | 76,426 ± 0 | 5.18 | 3.5 |
| 50 | 2,420,083 ± 30 | 48,402 ± 0.6 | 93,525 ± 4 | 1,870.5 ± 0.1 | 76,426 ± 0 | 25.88 | 5.7 |
| 100 | 4,840,146 ± 51 | 48,401 ± 0.5 | 93,524 ± 5 | 935.2 ± 0.1 | 76,425 ± 4 | 51.75 | 6.6 |

Smallest tested N where the first batch is cheaper than issuing one by one: 10. For the second batch: 10.

## Revocation of one diploma, mean ± standard deviation over 10 runs (same reason, "diploma withdrawn")

| N | revoke() (issued one by one) | revokeFromBatch() (issued in a batch) | Difference |
|---:|---:|---:|---:|
| 1 | 74,863 ± 5.8 | 78,183 ± 3.8 | +3,319 |
| 10 | 74,865 ± 5.1 | 80,853 ± 403.8 | +5,988 |
| 50 | 74,866 ± 3.8 | 82,527 ± 368.3 | +7,661 |
| 100 | 74,863 ± 5.8 | 83,204 ± 393.5 | +8,340 |

## Clique check (one measurement, separate test registry) against the Hardhat runs

| Case | Clique | Hardhat mean | Hardhat min to max | Difference | Inside the Hardhat range |
|---|---:|---:|---:|---:|---|
| issue, 1 diploma | 48,403 | 48,399 | 48,391 to 48,403 | +0.01 % | yes |
| issue one by one, 10 diplomas (total) | 484,018 | 484,013 | 483,994 to 484,030 | +0.00 % | yes |
| issueBatch, 10 diplomas (first batch) | 93,526 | 93,526 | 93,526 to 93,526 | +0.00 % | yes |
| issueBatch, 100 diplomas (second batch) | 76,426 | 76,425 | 76,414 to 76,426 | +0.00 % | yes |
