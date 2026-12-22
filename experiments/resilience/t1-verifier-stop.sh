#!/usr/bin/env bash
# Test a: stop the Verifier for 2 minutes, restart it, time how long it takes to catch up. traffic.js runs throughout.
# Usage: experiments/resilience/t1-verifier-stop.sh <pow|clique>
. "$(dirname "$0")/lib.sh" "${1:-}" verifier-stop
SINCE="$(now)"; log "TEST a ($NET): stop the Verifier for 2 min, restart, time the catch-up"
wait_ok || exit 1
state before
traffic_start 240; sleep 10
log "docker stop $NET-verifier"; docker stop "$NET-verifier" >/dev/null; T_STOP="$(now)"; log "verifier stopped at $T_STOP"
wait_real 60; state during-60s
wait_real 60; state during-120s
log "docker start $NET-verifier"; docker start "$NET-verifier" >/dev/null; T_START="$(now)"; log "verifier started at $T_START"
CATCH="$(time_until 300 caught_up verifier)"; log "catch-up time after restart (real seconds): $CATCH"
echo "$CATCH" > "$OUT/catch-up-seconds.txt"
state after-catch-up
traffic_wait
wait_ok || exit 1
state after-recovery
save_logs "$SINCE"; log "TEST a done"
[[ "$CATCH" != "timeout" ]]
