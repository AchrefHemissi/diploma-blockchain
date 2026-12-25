#!/usr/bin/env bash
# Test e: stop Ministry for 2 minutes. Clique should halt (2 signers, the survivor may sign one more block at most)
# while reads through the RPC filter keep working; PoW should go on, more slowly. traffic.js runs throughout.
# The head is sampled every 5 s: through the RPC filter (reads) and over the University IPC.
# Usage: experiments/resilience/t4-ministry-stop.sh <pow|clique>
. "$(dirname "$0")/lib.sh" "${1:-}" ministry-stop
SINCE="$(now)"; log "TEST e ($NET): stop Ministry for 2 min; reads through the filter ($FILTER_URL)"
wait_ok || exit 1
SAMPLES="$OUT/samples.csv"; echo "utc,phase,university_head,filter_head,filter_call" > "$SAMPLES"
PHASE=before; STOPSAMP="$OUT/.stop-sampling"; : > "$STOPSAMP"
# Read used as the "filter_call" sample. Once the registry is deployed the filter refuses any other eth_call target,
# so call batchCount() (0x06f13056) on it, as network/rpc-filter/check.sh does: ok = a 32-byte result.
# Without a deployment, keep the old call to an address with no code: ok = "0x".
DEPLOYMENT="$ROOT/deployments/$NET.json"
if [[ -f "$DEPLOYMENT" ]]; then
  REGISTRY="$(node -e 'console.log(require(process.argv[1]).address)' "$DEPLOYMENT")"
  CALL_TO="$REGISTRY"; CALL_DATA="0x06f13056"; CALL_OK='^0x[0-9a-f]{64}$'
else
  CALL_TO="0x1111111111111111111111111111111111111111"; CALL_DATA="0x"; CALL_OK='^0x$'
fi
rpc() { curl -s --max-time 5 -X POST -H 'Content-Type: application/json' --data "$1" "$FILTER_URL"; }
sampler() {
  while [[ -f "$STOPSAMP" ]]; do
    local u f c
    u="$(gx university 'eth.blockNumber' | tr -d '"')"
    f="$(rpc '{"jsonrpc":"2.0","id":1,"method":"eth_blockNumber","params":[]}' | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(parseInt(JSON.parse(s).result,16))}catch(e){console.log("FAIL")}})')"
    c="$(rpc "{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"eth_call\",\"params\":[{\"to\":\"$CALL_TO\",\"data\":\"$CALL_DATA\"},\"latest\"]}" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(new RegExp(process.argv[1]).test(JSON.parse(s).result)?"ok":"FAIL")}catch(e){console.log("FAIL")}})' "$CALL_OK")"
    echo "$(now),$(cat "$OUT/.phase"),$u,$f,$c" >> "$SAMPLES"; sleep 4
  done
}
echo before > "$OUT/.phase"; state before
traffic_start 300; sampler & SAMPLER=$!
wait_real 60                                         # 60 s baseline with both nodes up
echo during > "$OUT/.phase"; log "docker stop $NET-ministry"; docker stop "$NET-ministry" >/dev/null; T_STOP="$(now)"
wait_real 60; state during-60s
wait_real 60; state during-120s
echo after > "$OUT/.phase"; log "docker start $NET-ministry"; docker start "$NET-ministry" >/dev/null
wait_ok; RC=$?
traffic_wait; rm -f "$STOPSAMP"; wait "$SAMPLER" 2>/dev/null
state after-recovery
node -e '
  const rows=require("fs").readFileSync(process.argv[1],"utf8").trim().split("\n").slice(1).map(l=>l.split(","));
  for(const ph of ["before","during","after"]){
    const r=rows.filter(x=>x[1]===ph&&/^\d+$/.test(x[2])); if(r.length<2){console.log(ph,"too few samples");continue}
    const secs=(new Date(r[r.length-1][0])-new Date(r[0][0]))/1000, blocks=Number(r[r.length-1][2])-Number(r[0][2]);
    const reads=rows.filter(x=>x[1]===ph);
    console.log(ph.padEnd(7),"blocks",blocks,"in",secs.toFixed(0),"s ->",blocks>0?(secs/blocks).toFixed(1)+" s per block":"no block","; filter reads ok:",reads.filter(x=>/^\d+$/.test(x[3])&&x[4]==="ok").length+"/"+reads.length);
  }' "$SAMPLES" | tee -a "$EVENTS" "$OUT/summary.txt"
save_logs "$SINCE"; log "TEST e done"
exit $RC
