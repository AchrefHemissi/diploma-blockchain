# Consensus comparison: PoW vs Clique (README §10.1)

**First measurement, 1 run.** The 10-run campaign is A1 Step 6. Conditions: [`../conditions.md`](../conditions.md).
Idle networks: no transactions, empty blocks only.

## How to run

One network at a time (stop the other with its `stop.sh`; the chain is kept). Run from the repository root.

```bash
network/<pow|clique>/scripts/snapshot.sh          # wait for OK, then wait 3 more minutes
experiments/consensus/cpu.sh <pow|clique> [120]   # CPU of the 3 containers every ~2 s
node experiments/consensus/block-time.js <pow|clique> [100]   # gaps of the last 100 blocks (skips block 0)
```

Output goes to `results/`: `cpu-<network>-<time>.csv` (raw samples: UTC time, network, node, cpu %) and one appended row per run in `block-time.csv`.
`block-time.js` exits with an error if the chain has fewer than N+1 blocks after block 0.

## Results

**Block time** (timestamp gaps of 100 consecutive blocks)

| | PoW | Clique |
|---|---|---|
| Blocks in window | 551 to 651 | 200 to 300 |
| Mean gap | 1.00 s | 5.00 s |
| Standard deviation | 0.00 s | 0.00 s |
| Min / max | 1 s / 1 s | 5 s / 5 s |
| Difficulty, start / end of window | 163286 / 171653 | 2 / 2 |

PoW difficulty started at 131072 (genesis), was 148914 at the first block after the restart and kept rising: it was not constant. A separate wall-clock check taken a few minutes later (blocks 674 to 721 in 58.3 s) gave 1.24 s per block and a difficulty of 173580 to 177585.

**CPU per node** (`docker stats`, 120 s, 59 to 60 samples, 100% = one full core)

| Node | PoW mean ± std | Clique mean ± std |
|---|---|---|
| University | 98.0% ± 0.7% | 0.2% ± 0.3% |
| Ministry | 97.8% ± 0.7% | 0.2% ± 0.4% |
| Verifier | 0.9% ± 0.8% | 0.1% ± 0.3% |

## Follow-up: PoW timestamps against the clock (observation only)

`block-time.js` now also reports the **wall-clock block time** (new blocks divided by real elapsed time) and how far the latest block timestamp is from this machine's clock. The container clock and the host clock agreed (checked with `date +%s` on both).

| Observation (PoW, later session) | Value |
|---|---|
| Latest block timestamp minus clock, 45 samples over 90 s | +6 to +13 s (mean +9.7 s): timestamps were **ahead** of real time, shrinking slowly |
| Same, from `block-time.js` | +8.3 s |
| Wall-clock block time, blocks 931 to 1027 | 98 s for 96 blocks = 1.02 s per block |
| Wall-clock block time, `block-time.js --wall=60` | 58 blocks in 58.0 s = 1.00 s per block |
| Timestamp gaps, blocks 997 to 1097 | all exactly 1 s (mean 1.00, std 0.00) |
| Difficulty | 186058 (block 931) to 201677 (block 1097): still rising |
| Earlier, same chain | wall clock 1.24 s per block (blocks 674 to 721); timestamp ahead of the clock by about 6 s, then 5 s behind, in single readings |

What this shows: in the later run the wall-clock block time (1.00 to 1.02 s) matches the timestamp gaps (1 s), and the timestamps were ahead of the clock by several seconds. The wall-clock block time was not constant across the session (1.24 s earlier, about 1.0 s later). I did not establish why the timestamps are ahead or why every gap is exactly 1 s, so no cause is claimed here. `block-time.csv` now has the wall-clock columns (empty for the first two rows, taken before the metric existed).

## Interpretation

- Clique block time is set by `period` (5 s) and was exactly 5 s in this window. PoW block time depends on difficulty and hash power: with this very low difficulty it is about 1 s, and the difficulty keeps rising, so the PoW figure drifts and is not a property of the protocol.
- The PoW timestamp gaps of exactly 1 s with zero deviation are not a precise block time. They were checked in a follow-up (section above): the timestamps ran ahead of the clock, and the wall-clock block time was not always 1 s. The explanation first written here (blocks found faster than the timestamp resolution) was not supported by the wall-clock number measured then (1.24 s per block) and has been removed.
- The cost difference is large. Each mining node uses about one full core (98%, the single miner thread) even with no transactions, whereas Clique signers use about 0.2%. The Verifier, which only validates, is cheap in both (0.9% for PoW, 0.1% for Clique).
- Limits: one run, empty blocks, an idle machine but not an isolated one, and a PoW difficulty far below a real network. Confirmation delay and fork behaviour (README §10.1) are not measured yet.
