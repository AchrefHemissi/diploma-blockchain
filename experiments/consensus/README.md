# Consensus comparison: PoW vs Clique (README §10.1)

**First measurement, 1 run, old PoW difficulty (genesis `0x20000`).** The PoW genesis difficulty was later retuned to `0x16e360` (see [`../conditions.md`](../conditions.md)); the PoW numbers in this first measurement and the follow-up below are labelled "old difficulty" and kept as they were. The 10-run campaign is A1 Step 6. Conditions: [`../conditions.md`](../conditions.md).
Idle networks: no transactions, empty blocks only.

## How to run

One network at a time (stop the other with its `stop.sh`; the chain is kept). Run from the repository root. Needs the signer-less account `outsider` (`keys/outsider`, funded in genesis) for the transaction scripts.

```bash
# one full measurement run (refuses to start if the other network is running; snapshot.sh must be OK)
experiments/consensus/run-all.sh <pow|clique> <run-number>     # run 0 = trial run, not part of the 10

# several runs in a row; stops at the first failure and can resume from a run number
experiments/consensus/campaign.sh <pow|clique> <first-run> <last-run>

# the pieces, each usable alone
experiments/consensus/cpu.sh <pow|clique> [120] [run]                          # CPU of the 3 containers every ~2 s
node experiments/consensus/block-time.js <pow|clique> [100] [--wall=30] [--run=N]  # timestamp gaps + wall-clock block time (30 s alone; run-all.sh uses 120 s)
node experiments/consensus/confirmation.js <pow|clique> [10] [--run=N]         # send to receipt, 100 ms polling
node experiments/consensus/traffic.js <pow|clique> <seconds>                   # one transfer every 3 s, no waiting
```

`run-all.sh` order: `snapshot.sh` must say OK (otherwise it stops), settle 180 s, then CPU 120 s, 10 confirmations, block time (up to 100 blocks that were produced after the settle period, with a 120 s wall-clock window), then one row in `results/runs.csv` with the start and end time, head block and difficulty. Options: `--settle=S`, `--cpu-seconds=S`, `--wall-seconds=S`, `--count=N`.

Output in `results/`: raw CSV per script (`cpu-<net>-run<N>-<time>.csv`, `confirmation-<net>-run<N>-<time>.csv`), summaries (`cpu-summary.csv`, `block-time.csv`, `confirmation-summary.csv`, `runs.csv`), all with the run number. `campaign.sh` calls `run-all.sh` for each run number in turn and stops at the first failure with the command to resume (`campaign.sh <net> <failed-run> <last-run>`); options such as `--settle=30` are passed through. Proofs: `proof/run-all-live-proof.txt` (snapshot and settle steps, a short live Clique run that is not kept in `results/`) and `proof/campaign-stops-on-failure.txt`.

`block-time.js` exits with an error if the chain has fewer than N+1 blocks after block 0.

**Notes on the scripts**
- `confirmation.js` polls the receipt every 100 ms itself (ethers' default 4 s polling would distort a 1 to 5 s delay) and waits a random 0 to 5 s between transfers. Without that pause every transfer would be sent right after a block, and Clique (period 5 s) would always show close to the full period.
- `traffic.js` counts nonces locally; if a send fails it logs it, re-reads the pending nonce and continues. It prints sent, confirmed, pending and failed.
- Transfers are 0.001 ETH (0.0001 ETH for `traffic.js`) from `outsider` to `university-issuer`, through the University RPC.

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

## Trial run (run 0, new PoW difficulty)

One trial run per network with `run-all.sh <net> 0`, to validate the scripts; it is **not** one of the 10 campaign runs. PoW genesis difficulty `0x16e360` (1,500,000). Files: `results/runs.csv`, `results/*-summary.csv`, `results/block-time.csv` (run 0), raw CSVs `results/*-run0-*.csv`.

| Metric | PoW | Clique |
|---|---|---|
| Difficulty, start / end of run | 1,411,177 / 1,420,845 | 2 / 2 |
| Timestamp gaps (blocks in window) | 41 (blocks 203 to 244) | 60 (blocks 541 to 601) |
| Gap mean, std, min, max | 9.10 s, 7.86 s, 1 s, 28 s | 5.00 s, 0.00 s, 5 s, 5 s |
| Wall-clock block time (120 s window) | 7.76 s (15 blocks in 116.3 s) | 5.06 s (23 blocks in 116.4 s) |
| Latest timestamp minus clock | -7.0 s | -2.7 s |
| CPU University, mean ± std | 97.5% ± 0.4% | 0.3% ± 0.4% |
| CPU Ministry | 97.5% ± 0.4% | 0.2% ± 0.4% |
| CPU Verifier | 0.1% ± 0.3% | 0.2% ± 0.3% |
| Confirmation delay, 10 transfers (mean ± std, min to max) | 11.1 s ± 6.5 s (3.0 to 22.1 s) | 4.5 s ± 1.1 s (2.5 to 6.0 s) |

What the trial shows:
- With the retuned difficulty the PoW gaps are no longer pinned at 1 s: they vary widely (std about equal to the mean, as expected for a random mining process). The mean (9.1 s over 41 blocks) is below the 13 s design target, and the 15-block wall-clock window (7.76 s) is a noisy estimate; both are single short samples.
- PoW confirmation takes about as long as the wait for the next block, with a large spread. Clique confirmation is bounded by the 5 s period (2.5 to 6.0 s here).
- CPU is the same pattern as in the first measurement: one core per mining node for PoW, almost nothing for Clique.

Two problems found while validating the scripts, both fixed in `run-all.sh`:
1. A chain that was stopped and restarted has one huge timestamp gap at the restart (2098 s for Clique in a first attempt, because the window reached back across the stop). The block-time window now starts after the settle period.
2. After a restart PoW miners need 1 to 2 minutes to rebuild their DAG (gaps of 109 s and 41 s at the start of the first PoW attempt). The settle period (180 s by default) covers it and the window starts after it.

The window therefore holds fewer than 100 blocks (41 for PoW, 60 for Clique) in a default run. The wall-clock window of `run-all.sh` is 120 s by default, because 30 s caught only 5 PoW blocks. A 120 s timer lasts about 116.3 s of real time in this WSL2 setup (see [`../conditions.md`](../conditions.md), "Clocks"), so the window is recorded with both elapsed times.

How run 0 was taken: the chains were already running and in agreement, but `run-all.sh` had lost its `snapshot.sh` check and settle step by mistake at that point (restored afterwards, with a live proof in the pull request). The confirmation delays of run 0 were timed with `performance.now()`, which runs about 3% fast here, so they are about 3% too high; `confirmation.js` now uses `Date.now()`.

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
