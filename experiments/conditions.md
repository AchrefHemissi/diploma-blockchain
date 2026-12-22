# Experimental conditions

Machine and software used for the measurements in `experiments/` (recorded 2026-12-22).

| Item | Value |
|---|---|
| CPU | 12th Gen Intel Core i5-12400F, 6 cores / 12 threads |
| RAM | 12 GB visible to WSL (11.7 GiB) |
| OS | Windows host, WSL2 Ubuntu 24.04.3 LTS, kernel 6.18.58.1-microsoft-standard-WSL2 |
| Docker | Docker Desktop, engine 29.1.3 (WSL2 backend; 12 CPUs visible in the containers) |
| Geth | 1.11.6-stable (`ethereum/client-go:v1.11.6`) |
| Node | v24.11.1, ethers v6 |

## Network settings

| | PoW | Clique |
|---|---|---|
| chainId / networkid | 42 | 43 |
| Nodes | 3 (University, Ministry mine; Verifier does not) | 3 (University, Ministry sign; Verifier does not) |
| Initial difficulty | `0x16e360` (1,500,000) in genesis (see below); adjusts on its own. Before 2026-12-22 17:53 UTC it was `0x20000` (131072): the "old difficulty" results | `0x1` in genesis (blocks carry 2 in turn, 1 out of turn) |
| Miner threads | 1 per mining node (`--miner.threads 1`) | not applicable |
| Block period | none (Ethash) | `period` 5 s, `epoch` 30000 |
| Gas limit | 30M | 30M |
| Transactions | none: empty blocks only | none: empty blocks only |

## Method notes

- One network runs at a time; the other one is stopped (`stop.sh` keeps its chain data).
- Each run: wait until `snapshot.sh` prints OK, wait 3 more minutes, then `cpu.sh` for 120 s, then `block-time.js` for the last 100 blocks.
- CPU is `docker stats` CPU %, where 100% = one full CPU core of this machine.
- This is a single run per network. The multi-run campaign is A1 Step 6.
- Other programs were running on the machine (VS Code, a browser, the Claude Code session), so CPU numbers include some background noise.

## PoW genesis difficulty (retuned)

The first measurement ran at genesis difficulty `0x20000` and the difficulty climbed (131072 to about 200000 in under an hour) while blocks came every ~1 s: far from equilibrium. For the measurement campaign the genesis difficulty was set from the machine's hash rate:

- Hash rate, measured on the existing chain as total work divided by wall time: 120 blocks (1266 to 1385) in 232.3 s, sum of difficulties 26,424,709, so about **114,000 H/s** for the two mining nodes together (one thread each). An earlier 48-block window gave about 115,000 H/s.
- Target block time 13 s, so difficulty = 114,000 x 13 = 1.48 million, rounded to **1,500,000 (`0x16e360`)**.
- The PoW chain was wiped once (`init.sh --force`, PoW only; Clique untouched) and restarted.
- Check on the new chain, 52 blocks (`results/pow-new-genesis-difficulty.txt`): difficulty 1,427,532 at block 1 and 1,442,217 at block 52 (min 1,419,879, max 1,442,217), a linear trend of +0.03% per block, +1.5% over the 52 blocks; the mean difficulty of the first and second half was 1,424,872 and 1,435,743. Mean timestamp gap 8.98 s (std 11.4 s, min 1 s, max 73 s). So there is no strong upward trend, but the difficulty does creep up slightly and blocks were faster (9.0 s) than the 13 s target: the hash rate estimate was probably a little low, or the hash rate varies with the machine's load. The 13 s target is therefore approximate.
- Results taken before this change are labelled "old difficulty" and are kept.
