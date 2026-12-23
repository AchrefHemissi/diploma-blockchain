# Resilience tests: PoW and Clique

Five behaviours of the private network when a node stops, loses its connection, or the network is split. Each test was run once on PoW (chainId 42) and once on Clique (chainId 43), one network at a time, with the other network stopped. The raw data is in [`results/`](results/).

Everything below is what was observed in these runs. One run per test and network is not enough for averages: the numbers show what happened, not how much it varies.

## Method

- Scripts: [`run-tests.sh`](run-tests.sh) runs the four test scripts in order; [`lib.sh`](lib.sh) holds the shared helpers; [`signtx.js`](signtx.js) signs transactions offline.
- Before each test `snapshot.sh` must report OK (same block and hash on the 3 nodes, 2 peers each, not syncing). After each test it must report OK again before the next one starts.
- Per node, a state line is recorded before, during and after the fault: block number, hash, peer count, `eth.syncing`, transaction pool (pending/queued). It is read with `docker exec <node> geth attach` on the IPC socket. Files: `states.jsonl` (machine readable) and `events.txt` (readable) in each result folder.
- `traffic.js` (one transfer every 3 s from the University RPC) runs during tests a, b and e. Its output is in `traffic.txt` and its final line is repeated in `events.txt`.
- Logs of the 3 nodes for the test period are saved in each folder (`log-*.txt`); lines containing "Chain reorg detected" are in `reorg-*.txt`.
- Results folder naming: `<network>-<test>/`. `*-INVALID/` folders are attempts that were excluded and are kept for the record, each with a `REASON.txt`; they are not used below.

| Test | Script | Result folder |
|---|---|---|
| a. Stop the Verifier, restart | [`t1-verifier-stop.sh`](t1-verifier-stop.sh) | `<net>-verifier-stop/` |
| b. Disconnect the Verifier from the Docker network, reconnect with the same IP | [`t2-verifier-disconnect.sh`](t2-verifier-disconnect.sh) | `<net>-verifier-disconnect/` |
| c + d. Split the network (University alone against Ministry + Verifier) for 5 min, then reconnect | [`t3-split-reconnect.sh`](t3-split-reconnect.sh) | `<net>-split-reconnect/` |
| e. Stop the Ministry | [`t4-ministry-stop.sh`](t4-ministry-stop.sh) | `<net>-ministry-stop/` |

Run: `network/<net>/scripts/start.sh`, wait for `snapshot.sh` OK, then `experiments/resilience/run-tests.sh <net>`. Stop the network with `network/<net>/scripts/stop.sh`.

## Things to know before reading the numbers

- **Repeated PoW tests a and b.** The first PoW runs of tests a and b lasted about 297 s instead of the planned 120 s (stop 22:25:17, start 22:30:15; disconnect 22:30:37, reconnect 22:35:34 on 2026-12-22). Cause: `state()` in `lib.sh` used a bare `wait`, which also waited for `traffic.js` (240 s, running in the background). The state "during-60s" therefore returned only when `traffic.js` ended, and only then did the second 60 s wait start: 60 s + the rest of the `traffic.js` run + 60 s, which matches the timestamps. After the fix (`wait` only for the node queries) the two tests were repeated on PoW on 2026-12-23; the first runs are kept in `results/pow-verifier-stop-INVALID/` and `results/pow-verifier-disconnect-INVALID/` with `REASON.txt` and are not used below. The repeated runs lasted 122.5 s (a: stop 08:24:43.85, start 08:26:46.34) and 120.6 s (b: disconnect 08:29:13.0, reconnect 08:31:13.6). The Clique runs of the same tests were made with the fixed `lib.sh` and lasted 120 s.
- **Catch-up time in tests a and b.** In test b the script first waits for the peer count to return to 2 and then times the catch-up, so the printed "caught up … from the reconnect" value starts after the peers returned. The time since the reconnect is the sum: PoW 16.04 + 0.39 = 16.4 s, Clique 10.88 + 0.58 = 11.5 s. In test a the catch-up is timed from the restart (PoW 3.3 s, Clique 11.4 s).
- **Failed attempt (test e).** The first PoW run of test e got stuck because of the same bare `wait` in `state()`: it also waited for the background sampler, so the script never got past the first "during" snapshot with the Ministry stopped (about 13 minutes). I stopped it by hand, restarted the Ministry (`snapshot.sh` OK), fixed `lib.sh` (wait only for the node queries) and repeated the test. The first attempt is kept in `results/pow-ministry-stop-attempt1-INVALID/` with `REASON.txt`. The same bug is what made PoW tests a and b run long (first bullet above), which was only recognised afterwards; tests a and b were then repeated. Tests c and d were not affected: they do not use a background `traffic.js` or sampler while `state()` runs.
- The PoW block production in these tests is random; one run says little about the typical block time (see [`../consensus/`](../consensus/README.md) for 10 runs).

## Results

### a. Stop the Verifier, restart

| | PoW | Clique |
|---|---|---|
| Outage (docker stop to docker start) | 122.5 s | 120 s |
| University and Ministry during the outage | kept going; 1 peer each (University head 1118 at +60 s, 1119 at +120 s: PoW blocks are slow) | kept going; 1 peer each |
| Verifier head at restart vs the others | behind (it was down) | behind |
| Catch-up after restart (until within 1 block of the University, same hash) | 3.3 s | 11.4 s |
| Transfers sent / confirmed (traffic.js) | 80 / 80 | 80 / 80 |
| `snapshot.sh` after | OK | OK |
| "Chain reorg detected" lines | 0 | 0 |

The Verifier came back with its two peers (static peers in `config.toml`), synced by itself and agreed with the others. Nothing was lost.

### b. Disconnect the Verifier (`docker network disconnect`), reconnect with the same IP

| | PoW | Clique |
|---|---|---|
| Outage | 120.6 s | 120 s |
| Verifier while disconnected | still running, 0 peers, head frozen (1139 while the University went from 1148 to 1154) | 0 peers, head frozen |
| Verifier txpool while disconnected | 1 pending | 1 pending |
| Peers back to 2, after the reconnect | 16.0 s | 10.9 s |
| Head equal to the University's, after the peers returned | 0.4 s more | 0.6 s more |
| Transfers sent / confirmed | 80 / 80 | 80 / 80 |
| Read through the RPC filter after the reconnect (`eth_blockNumber`) | answered | answered |
| `snapshot.sh` after | OK | OK |
| "Chain reorg detected" lines | Ministry 1 (depth 1, block 1144, at 08:29:44, during the disconnect, between the two nodes that were still connected), others 0 | 0 |

The reconnect used `--ip` and the aliases `verifier` and `<net>-verifier`, so the RPC filter (which reaches the Verifier by the name `verifier`) worked again without a restart. A `docker network connect` without the aliases was not tried here.

### c + d. Split for 5 minutes, then reconnect

Setup: University disconnected from the network; Ministry and Verifier stayed together (the University has 0 peers, the other two have 1 each). Four transactions were signed offline beforehand: one sent only to the University (`uniOnly`), one only to the Ministry (`minOnly`), and two with the same sender and the same nonce (`conflictA` to the University, `conflictB` to the Ministry). The fork point was block 1018 on PoW and block 1760 on Clique.

| | PoW | Clique |
|---|---|---|
| Blocks produced on the University side during the split | 17 | 2 (1761, 1762), 1761 identical on both sides |
| Blocks produced on the Ministry + Verifier side | 9 at the time of the check, 11 dropped in total according to the reorg line | 1 (1761, the same block) |
| Time to the same head on all 3 nodes after the reconnect | 29.1 s | 5.1 s |
| Winning branch | the University's (longer: 17 blocks against 9 to 11) | the University's (it had one more block) |
| Blocks of the other side dropped | Ministry side: all blocks after 1018 (9 recorded when I looked, 11 in the log line `drop=11 add=11`) | none of those recorded; the Verifier logged two reorg lines (`drop=1 add=1`, then `drop=1 add=2`), at block 1762 |
| "Chain reorg detected" lines | Ministry 1, Verifier 1, University 0 | Verifier 2, University 0, Ministry 0 |
| `uniOnly` | mined, block 1021 | mined, block 1764 |
| `minOnly` | mined on the Ministry side in block 1019; dropped by the reorg and then mined again in block 1038 | mined, block 1764 |
| `conflictA` (University) | mined, block 1021, stays | mined, block 1764, stays |
| `conflictB` (Ministry) | not on the final chain, not known to any node afterwards | not on the final chain, not known to any node afterwards |
| `snapshot.sh` after | OK, head 1040 | OK, head 1767 |

On both networks the final chain contains the branch of the University, `uniOnly` and `conflictA`; the transaction `conflictB`, which had been valid on the Ministry's branch, disappeared (it was in a dropped block and could not be re-included because the same nonce was already used). On PoW, `minOnly` survived: the transaction returned to the pool after the reorg and was mined again.

Because Clique has two signers and each may sign only one of any two consecutive blocks, the isolated sides could produce almost nothing during the 5 minutes (2 blocks and 1 block against 17 and 9 on PoW), so the split on Clique mostly looked like a halt on both sides. The pending transactions waited and were mined once the nodes were joined.

### e. Stop the Ministry for 2 minutes

Reads were sent through the RPC filter (`eth_blockNumber`, `eth_call`) every 4 s and the University head was read through the IPC in parallel.

| | PoW | Clique |
|---|---|---|
| Blocks during the stop | 9 in 114 s (12.6 s per block) | 0 in 114 s (head stayed at 1780) |
| Blocks before the stop (window of 59 s) | 1 | 12 (4.9 s per block) |
| Blocks after the restart | 10 in 130 s (13.0 s per block) | 22 in 118 s (5.4 s per block) |
| Reads through the filter | 28 / 28 ok during the stop | 28 / 28 ok during the stop |
| Transfers sent / confirmed | 100 / 100 | 100 / 100 (the transfers waited in the pool: 41 pending at the end of the stop, mined after the restart) |
| `snapshot.sh` after | OK | OK |

On Clique block production stopped when the Ministry was stopped (consistent with the Clique rule that a signer may not sign two blocks in a row when there are two signers; the University's log was not checked for the "signed recently" message in this run) and restarted when the Ministry returned; reads kept working all the time. On PoW the University kept mining alone; the 59 s baseline window holds only one block, so no before/after comparison of the speed can be made from this run.

## Interpretation (only what the observations support)

- **Losing the read-only node has no effect on the chain** on either network: the other two nodes continue, and the Verifier catches up by itself: 3 s (PoW) and 11 s (Clique) after a restart, 16 s (PoW) and 11 s (Clique) after a reconnect, counted until it is within one block of the University. A diploma verifier that goes offline therefore needs no manual action.
- **A split on PoW creates two chains; the longer one wins** and the shorter side's blocks are discarded: here 9 to 11 blocks on the Ministry side. Transactions on the discarded side are not lost unless they conflict with the winning chain; the conflicting one (same sender and nonce) was lost.
- **A split on Clique mostly stops production** (2 signers), so little can diverge in 5 minutes; the nodes agreed 5 s after the reconnect.
- **A single signer down stops the Clique chain** (0 blocks in 114 s) but not reads; on PoW the same event does not stop it. This matches the choice of two signers in the Clique design: the trade is availability of writes for a fixed block time and no idle CPU use.
- **Limits.** One run per test and network. The split was a clean network cut, not a partial or flapping one, and no transaction was sent during the split other than the four listed above (and the traffic of the other tests).
