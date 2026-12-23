#!/usr/bin/env bash
# Test b: disconnect the Verifier from the Docker network for 2 minutes (container keeps running), then reconnect it
# with the same IP. traffic.js runs throughout. The Verifier is read over its IPC (a disconnected container has no network).
# Usage: experiments/resilience/t2-verifier-disconnect.sh <pow|clique>
. "$(dirname "$0")/lib.sh" "${1:-}" verifier-disconnect
SINCE="$(now)"; log "TEST b ($NET): disconnect the Verifier from $DOCKER_NET for 2 min, reconnect with ${IP[verifier]}"
wait_ok || exit 1
state before
traffic_start 240; sleep 10
log "docker network disconnect $DOCKER_NET $NET-verifier"; docker network disconnect "$DOCKER_NET" "$NET-verifier" || { log "disconnect failed"; exit 1; }
wait_real 60; state during-60s
wait_real 60; state during-120s
# --alias keeps the compose service name "verifier" that the RPC filter resolves
log "docker network connect --ip ${IP[verifier]} --alias verifier $DOCKER_NET $NET-verifier"
docker network connect --ip "${IP[verifier]}" --alias verifier --alias "$NET-verifier" "$DOCKER_NET" "$NET-verifier" || { log "reconnect failed"; exit 1; }
T_RECONNECT="$(now)"; log "reconnected at $T_RECONNECT"
peers_back() { [[ "$(gx verifier 'admin.peers.length' | tr -d '"')" == "2" ]]; }
PEERS="$(time_until 300 peers_back)"; log "peers back to 2 after (real seconds): $PEERS"
CATCH="$(time_until 300 caught_up verifier)"; log "caught up after reconnect (real seconds, from the reconnect): $CATCH"
printf 'peers_back_s=%s\ncatch_up_s=%s\n' "$PEERS" "$CATCH" > "$OUT/times.txt"
state after-catch-up
traffic_wait
wait_ok || exit 1
state after-recovery
log "filter check after reconnect:"; curl -s --max-time 10 -X POST -H 'Content-Type: application/json' --data '{"jsonrpc":"2.0","id":1,"method":"eth_blockNumber","params":[]}' "$FILTER_URL" | tee -a "$EVENTS"; echo | tee -a "$EVENTS" >/dev/null
save_logs "$SINCE"; log "TEST b done"
[[ "$PEERS" != "timeout" && "$CATCH" != "timeout" ]]
