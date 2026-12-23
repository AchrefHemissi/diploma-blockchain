#!/usr/bin/env bash
# Runs the four resilience tests on ONE network (the other must be stopped), one after another.
# Usage: experiments/resilience/run-tests.sh <pow|clique>
# If a test fails: its data is kept but marked INVALID (folder renamed, REASON.txt), the network is brought back
# (snapshot.sh OK, one node restart at most), and the test is repeated once. If the repeat fails too, the test is
# skipped and noted in results/<net>-run-summary.txt; if the network cannot recover, the sequence stops.
set -uo pipefail
NET="${1:-}"; [[ "$NET" == "pow" || "$NET" == "clique" ]] || { echo "Usage: $0 <pow|clique>" >&2; exit 2; }
HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$HERE/../.."
OTHER=$([[ "$NET" == "pow" ]] && echo clique || echo pow)
if docker ps --format '{{.Names}}' | grep -q "^$OTHER-"; then echo "REFUSED: the $OTHER network is running" >&2; exit 1; fi
for n in university ministry verifier; do [[ "$(docker inspect -f '{{.State.Running}}' "$NET-$n" 2>/dev/null)" == "true" ]] || { echo "REFUSED: $NET-$n is not running" >&2; exit 1; }; done
SUM="$HERE/results/$NET-run-summary.txt"; : > "$SUM"
note() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $*" | tee -a "$SUM"; }
TESTS=(t1-verifier-stop:verifier-stop t2-verifier-disconnect:verifier-disconnect t3-split-reconnect:split-reconnect t4-ministry-stop:ministry-stop)
for item in "${TESTS[@]}"; do
  script="${item%%:*}"; name="${item##*:}"; dir="$HERE/results/$NET-$name"
  for attempt in 1 2; do
    rm -rf "$dir"; note "START $NET $name (attempt $attempt)"
    if "$HERE/$script.sh" "$NET" > "$HERE/results/$NET-$name.console.txt" 2>&1; then note "OK    $NET $name (attempt $attempt)"; break; fi
    note "FAIL  $NET $name (attempt $attempt): see results/$NET-$name.console.txt"
    mv "$dir" "$dir-attempt$attempt-INVALID" 2>/dev/null; mv "$HERE/results/$NET-$name.console.txt" "$dir-attempt$attempt-INVALID/console.txt" 2>/dev/null
    echo "attempt $attempt failed; excluded from the analysis. See console.txt and events.txt in this folder." > "$dir-attempt$attempt-INVALID/REASON.txt"
    # bring the network back before any repeat or the next test
    if ! "$ROOT/network/$NET/scripts/snapshot.sh" >/dev/null 2>&1; then
      note "network not in agreement: restarting the 3 nodes once"; docker restart "$NET-university" "$NET-ministry" "$NET-verifier" >/dev/null 2>&1; sleep 30
      ok=0; for i in $(seq 1 30); do "$ROOT/network/$NET/scripts/snapshot.sh" >/dev/null 2>&1 && { ok=1; break; }; sleep 10; done
      (( ok )) || { note "STOP  $NET did not recover after one restart: remaining tests not run"; exit 1; }
    fi
    # a test may have left a container stopped or disconnected
    docker start "$NET-university" "$NET-ministry" "$NET-verifier" >/dev/null 2>&1
    for n in university ministry verifier; do docker network connect --ip "$(case $n in university) echo 11;; ministry) echo 12;; verifier) echo 13;; esac | sed "s/^/$([[ $NET == pow ]] && echo 172.25.0. || echo 172.26.0.)/")" --alias "$n" "${NET}_${NET}-net" "$NET-$n" >/dev/null 2>&1; done
    sleep 20
  done
  [[ -d "$dir" ]] || note "SKIPPED $NET $name: failed twice"
done
note "finished $NET"
