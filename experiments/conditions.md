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
| Initial difficulty | `0x20000` (131072) in genesis; adjusts on its own | `0x1` in genesis (blocks carry 2 in turn, 1 out of turn) |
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
