#!/usr/bin/env bash
# One full measurement run on ONE network (the other must be stopped).
# Usage: experiments/consensus/run-all.sh <pow|clique> <run-number> [--settle=SECONDS] [--cpu-seconds=120] [--wall-seconds=120] [--count=10]
#   1. refuses to start if the other network's containers are running
#   2. snapshot.sh must say OK, then waits --settle seconds (default 180)
#   3. cpu.sh (idle CPU of the 3 nodes), confirmation.js (--count transfers, default 10), then block-time.js last
#      (up to 100 blocks, never before the end of the settle period; the wall-clock window is part of it):
#      timestamp gaps + wall-clock block time over --wall-seconds (default 120:
#      30 s caught only 5 PoW blocks in the trial, too few),
#   4. appends one row to results/runs.csv with the run number, times and the start/end difficulty
# Every script also writes its own files in results/, tagged with the run number.
set -euo pipefail
NET="${1:-}"; RUN="${2:-}"; shift 2 2>/dev/null || true
[[ "$NET" == "pow" || "$NET" == "clique" ]] && [[ "$RUN" =~ ^[0-9]+$ ]] || { echo "Usage: $0 <pow|clique> <run-number> [--settle=S] [--cpu-seconds=S] [--wall-seconds=S] [--count=N]" >&2; exit 2; }
SETTLE=180; CPU=120; WALL=120; COUNT=10
for a in "$@"; do case "$a" in --settle=*) SETTLE="${a#*=}";; --cpu-seconds=*) CPU="${a#*=}";; --wall-seconds=*) WALL="${a#*=}";; --count=*) COUNT="${a#*=}";; *) echo "unknown option $a" >&2; exit 2;; esac; done
HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$HERE/../.."
OTHER=$([[ "$NET" == "pow" ]] && echo clique || echo pow)

if docker ps --format '{{.Names}}' | grep -q "^$OTHER-"; then
  echo "REFUSED: the $OTHER network is running ($(docker ps --format '{{.Names}}' | grep "^$OTHER-" | tr '\n' ' ')). Stop it first: network/$OTHER/scripts/stop.sh" >&2; exit 1
fi
for n in university ministry verifier; do
  [[ "$(docker inspect -f '{{.State.Running}}' "$NET-$n" 2>/dev/null)" == "true" ]] || { echo "REFUSED: $NET-$n is not running (network/$NET/scripts/start.sh)" >&2; exit 1; }
done
"$ROOT/network/$NET/scripts/snapshot.sh" || { echo "REFUSED: snapshot.sh did not say OK (3 nodes, same block and hash, 2 peers each, not syncing)" >&2; exit 1; }
if (( SETTLE > 0 )); then echo "Settling for $SETTLE s before measuring..."; sleep "$SETTLE"; fi

head_info() { (cd "$ROOT" && node -e '
  const {JsonRpcProvider}=require("ethers"); const c=require("./config/networks.json")[process.argv[1]];
  const p=new JsonRpcProvider(c.university); p.getBlock("latest").then(b=>{console.log(b.number+" "+b.difficulty);p.destroy()})' "$NET"); }
read -r H0 D0 <<<"$(head_info)"; START="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
# The block-time window starts after the settle period, never before it: a chain that was stopped and restarted has
# one huge timestamp gap at the restart, and PoW miners need about 1 to 2 minutes to rebuild their DAG
# (the first trial showed gaps of 2098 s for Clique and 109 s for PoW inside the window).
FROM=$((H0 + 1))
echo "== run $RUN on $NET: start $START, head $H0, difficulty $D0"

echo "== CPU ($CPU s)";            "$HERE/cpu.sh" "$NET" "$CPU" "$RUN"
echo "== confirmation ($COUNT tx)"; node "$HERE/confirmation.js" "$NET" "$COUNT" --run="$RUN" || echo "(some transactions were not confirmed, see the CSV)"

echo "== block time (window starts at block $FROM)"; node "$HERE/block-time.js" "$NET" 100 --wall="$WALL" --run="$RUN" --from-block="$FROM"

read -r H1 D1 <<<"$(head_info)"; END="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
R="$HERE/results/runs.csv"
[[ -f "$R" ]] || echo "run,network,start_utc,end_utc,head_start,head_end,difficulty_start,difficulty_end" > "$R"
echo "$RUN,$NET,$START,$END,$H0,$H1,$D0,$D1" >> "$R"
echo "== done: run $RUN on $NET, $START to $END, difficulty $D0 -> $D1 (results/runs.csv)"
