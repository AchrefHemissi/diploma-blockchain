#!/usr/bin/env bash
# Shared helpers for the resilience tests. Source it: . lib.sh <pow|clique> <test-name>
# Nodes are read with docker exec + the Geth IPC socket (a container disconnected from its Docker network loses
# its published port, so HTTP from the host would not work).
set -uo pipefail
NET="${1:?usage: <pow|clique> <test-name>}"; TEST="${2:?usage: <pow|clique> <test-name>}"
[[ "$NET" == "pow" || "$NET" == "clique" ]] || { echo "network must be pow or clique" >&2; exit 2; }
RES_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$RES_DIR/../.."
NODES=(university ministry verifier)
DOCKER_NET="${NET}_${NET}-net"
if [[ "$NET" == "pow" ]]; then SUBNET=172.25.0; FILTER_URL=http://127.0.0.1:8080; UNI_RPC=http://127.0.0.1:8042; else SUBNET=172.26.0; FILTER_URL=http://127.0.0.1:9080; UNI_RPC=http://127.0.0.1:9042; fi
declare -A IP=([university]=$SUBNET.11 [ministry]=$SUBNET.12 [verifier]=$SUBNET.13)
OUT="$RES_DIR/results/$NET-$TEST"; mkdir -p "$OUT"
EVENTS="$OUT/events.txt"; STATES="$OUT/states.jsonl"

now() { date -u +%Y-%m-%dT%H:%M:%S.%3NZ; }
mono() { awk '{print $1}' /proc/uptime; }           # seconds, monotonic (runs about 3% fast in this WSL2, see experiments/conditions.md)
log() { echo "$(now) $*" | tee -a "$EVENTS"; }
gx() { docker exec "$NET-$1" geth attach --exec "$2" /data/geth.ipc 2>&1 | tail -1; }   # gx <node> <js>

# state_json <node>: one JSON object, or {"down":true} when the container is not running or its IPC does not answer
state_json() {
  local n="$1" js='var b=eth.getBlock("latest"),s=eth.syncing,t=txpool.status; JSON.stringify({block:b.number,hash:b.hash,peers:admin.peers.length,syncing:s?(s.currentBlock+"/"+s.highestBlock):false,pending:parseInt(t.pending),queued:parseInt(t.queued)})'
  local r; r="$(gx "$n" "$js" | sed 's/^"//; s/"$//; s/\\"/"/g')"
  [[ "$r" == "{"* ]] && echo "$r" || echo '{"down":true}'
}
# state <label>: the 3 nodes at the same instant, appended to states.jsonl and printed as a table
state() {
  local label="$1" t; t="$(now)"
  local tmp; tmp="$(mktemp -d)"
  local pids=(); for n in "${NODES[@]}"; do state_json "$n" > "$tmp/$n" & pids+=($!); done; wait "${pids[@]}"
  node -e '
    const fs=require("fs"),[tmp,label,t,out,...names]=process.argv.slice(1);
    const nodes={}; for(const n of names) nodes[n]=JSON.parse(fs.readFileSync(tmp+"/"+n,"utf8"));
    fs.appendFileSync(out,JSON.stringify({t,label,nodes})+"\n");
    console.log(t+" ["+label+"]");
    for(const n of names){const x=nodes[n]; console.log("  "+n.padEnd(11)+(x.down?"DOWN":"block="+String(x.block).padEnd(6)+" peers="+x.peers+" syncing="+x.syncing+" txpool="+x.pending+"/"+x.queued+" "+x.hash.slice(0,12)+"..."));}
  ' "$tmp" "$label" "$t" "$STATES" "${NODES[@]}" | tee -a "$EVENTS"
  rm -rf "$tmp"
}

# wait_ok: snapshot.sh must say OK within 300 s. If not: save the logs, restart the 3 nodes once, wait another
# 300 s. Returns 0 when OK, 1 when the network did not recover (the caller stops there).
wait_ok() {
  local attempt deadline
  for attempt in 1 2; do
    deadline=$(( $(date +%s) + 300 ))
    while (( $(date +%s) < deadline )); do
      if "$ROOT/network/$NET/scripts/snapshot.sh" > "$OUT/snapshot-after-$attempt.txt" 2>&1; then
        log "snapshot.sh OK (attempt $attempt)"; cat "$OUT/snapshot-after-$attempt.txt" | grep -E 'OK|block=|^[a-z]+ +[0-9]' >> "$EVENTS" 2>/dev/null; return 0
      fi
      sleep 10
    done
    log "NOT RECOVERED after 300 s (attempt $attempt): saving logs"
    for n in "${NODES[@]}"; do docker logs --tail 300 "$NET-$n" > "$OUT/log-unrecovered-$attempt-$n.txt" 2>&1; done
    if (( attempt == 1 )); then log "restarting the 3 nodes once"; docker restart "$NET-university" "$NET-ministry" "$NET-verifier" >/dev/null 2>&1; sleep 20; fi
  done
  log "NETWORK DID NOT RECOVER after one restart: stopping this test sequence"; return 1
}

save_logs() { # save_logs <since-iso>: container logs of the 3 nodes since that time, and the reorg lines
  local since="$1"
  for n in "${NODES[@]}"; do
    docker logs --since "$since" "$NET-$n" > "$OUT/log-$n.txt" 2>&1
    grep -E "Chain reorg detected|Imported new chain segment.*(reorg|side)|Ignoring already known|Dropped|Unwinding|Rewinding" "$OUT/log-$n.txt" > "$OUT/reorg-$n.txt" 2>/dev/null || true
  done
}

# wait_real <seconds>: waits that many seconds of REAL time (Date based). A plain sleep follows the monotonic timer,
# which runs about 3% fast in this WSL2 (experiments/conditions.md), so a "2 minute" sleep would last 116 s.
wait_real() { local end=$(( $(date +%s) + $1 )); while (( $(date +%s) < end )); do sleep 1; done; }

# caught_up <node>: 0 when the node's head is within 1 block of the University's head and has the same hash at its height
caught_up() {
  local n="$1" v h u
  v="$(gx "$n" 'eth.blockNumber' | tr -d '"')"; [[ "$v" =~ ^[0-9]+$ ]] || return 1
  h="$(gx "$n" "eth.getBlock($v).hash" | tr -d '"')"
  u="$(gx university "var b=eth.getBlock($v); (eth.blockNumber-$v)+' '+(b?b.hash:'none')" | tr -d '"')"
  [[ "${u%% *}" =~ ^[0-9]+$ ]] || return 1
  (( ${u%% *} <= 1 )) && [[ "${u#* }" == "$h" ]]
}
# time_until <max-seconds> <command...>: polls once a second; prints the elapsed real seconds when the command succeeds
time_until() { local max="$1"; shift; local t0; t0="$(date +%s.%N)"; local end=$(( $(date +%s) + max )); while (( $(date +%s) < end )); do if "$@" >/dev/null 2>&1; then echo "$(echo "$(date +%s.%N) - $t0" | bc)"; return 0; fi; sleep 1; done; echo "timeout"; return 1; }

# traffic_start <seconds>: traffic.js in the background (University RPC); traffic_wait prints its summary line
traffic_start() { node "$ROOT/experiments/consensus/traffic.js" "$NET" "$1" > "$OUT/traffic.txt" 2>&1 & TRAFFIC_PID=$!; log "traffic.js started for $1 s (pid $TRAFFIC_PID)"; }
traffic_wait() { wait "$TRAFFIC_PID" 2>/dev/null; log "traffic.js finished: $(tail -1 "$OUT/traffic.txt")"; }
