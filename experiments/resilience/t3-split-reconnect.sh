#!/usr/bin/env bash
# Tests c and d: split the network (University alone; Ministry + Verifier together) for 5 minutes, submit signed
# transactions to each side (one per side, plus two conflicting ones: same account and nonce, one per side), then
# reconnect and record which branch wins, the dropped blocks, the reorg log lines and what happened to each transaction.
# Usage: experiments/resilience/t3-split-reconnect.sh <pow|clique>
. "$(dirname "$0")/lib.sh" "${1:-}" split-reconnect
SINCE="$(now)"; log "TESTS c+d ($NET): isolate University from Ministry + Verifier for 5 min, then reconnect"
wait_ok || exit 1
state before-split
OUTSIDER="$(node -e 'console.log(require(process.argv[1]).outsider)' "$ROOT/config/accounts.json")"
ISSUER="$(node -e 'console.log(require(process.argv[1])["university-issuer"])' "$ROOT/config/accounts.json")"
ADMIN="$(node -e 'console.log(require(process.argv[1])["ministry-admin"])' "$ROOT/config/accounts.json")"
FORK="$(gx university 'eth.blockNumber' | tr -d '"')"; log "fork point (head before the split): block $FORK"
nonce() { gx university "eth.getTransactionCount('$1','pending')" | tr -d '"'; }
N_OUT="$(nonce "$OUTSIDER")"; N_ISS="$(nonce "$ISSUER")"; N_ADM="$(nonce "$ADMIN")"
sign() { node "$RES_DIR/signtx.js" "$NET" "$@"; }
TX_UNI="$(sign university-issuer "$N_ISS" "$OUTSIDER" 0.001)"      # only University side
TX_MIN="$(sign ministry-admin "$N_ADM" "$OUTSIDER" 0.002)"         # only Ministry side
TX_CA="$(sign outsider "$N_OUT" "$ADMIN" 0.003)"                   # conflict, University side
TX_CB="$(sign outsider "$N_OUT" "$ISSUER" 0.004)"                  # conflict, Ministry side (same account and nonce)
field() { node -e 'console.log(JSON.parse(process.argv[1])[process.argv[2]])' "$1" "$2"; }
log "signed: uni-only $(field "$TX_UNI" hash), min-only $(field "$TX_MIN" hash), conflict-A(University) $(field "$TX_CA" hash), conflict-B(Ministry) $(field "$TX_CB" hash) (outsider nonce $N_OUT)"
echo "$TX_UNI" "$TX_MIN" "$TX_CA" "$TX_CB" | tr ' ' '\n' | node -e 'const l=require("fs").readFileSync(0,"utf8").trim().split("\n");console.log(JSON.stringify({uniOnly:JSON.parse(l[0]),minOnly:JSON.parse(l[1]),conflictA:JSON.parse(l[2]),conflictB:JSON.parse(l[3])},null,1))' > "$OUT/transactions.json" 2>/dev/null || echo "$TX_UNI $TX_MIN $TX_CA $TX_CB" > "$OUT/transactions.json"

log "docker network disconnect $DOCKER_NET $NET-university"; docker network disconnect "$DOCKER_NET" "$NET-university" || { log "disconnect failed"; exit 1; }
T_SPLIT="$(now)"; sleep 5; state split-start
send() { gx "$1" "try { eth.sendRawTransaction('$2') } catch(e) { 'ERROR: '+e.message }" | tr -d '"'; }
log "University <- uni-only:   $(send university "$(field "$TX_UNI" raw)")"
log "University <- conflict A: $(send university "$(field "$TX_CA" raw)")"
log "Ministry   <- min-only:   $(send ministry "$(field "$TX_MIN" raw)")"
log "Ministry   <- conflict B: $(send ministry "$(field "$TX_CB" raw)")"

for m in 1 2 3 4; do wait_real 60; state "split-${m}min"; done
wait_real 60; state split-5min
# blocks each side produced after the fork point
sideblocks() { gx "$1" "var o=[];for(var i=$FORK+1;i<=eth.blockNumber;i++){var b=eth.getBlock(i);o.push({number:b.number,hash:b.hash,txs:b.transactions.length})};JSON.stringify(o)" | sed 's/^"//; s/"$//; s/\\"/"/g'; }
sideblocks university > "$OUT/side-university-blocks.json"; sideblocks ministry > "$OUT/side-ministry-blocks.json"
log "University side blocks after the fork: $(cat "$OUT/side-university-blocks.json")"
log "Ministry side blocks after the fork:   $(cat "$OUT/side-ministry-blocks.json")"
for h in "$(field "$TX_UNI" hash)" "$(field "$TX_CA" hash)"; do log "before reconnect, University knows $h: $(gx university "JSON.stringify(eth.getTransactionReceipt('$h')?{mined:eth.getTransactionReceipt('$h').blockNumber}:{mined:null,pooled:eth.getTransaction('$h')!=null})")"; done
for h in "$(field "$TX_MIN" hash)" "$(field "$TX_CB" hash)"; do log "before reconnect, Ministry knows $h: $(gx ministry "JSON.stringify(eth.getTransactionReceipt('$h')?{mined:eth.getTransactionReceipt('$h').blockNumber}:{mined:null,pooled:eth.getTransaction('$h')!=null})")"; done

log "docker network connect --ip ${IP[university]} --alias university $DOCKER_NET $NET-university"
docker network connect --ip "${IP[university]}" --alias university --alias "$NET-university" "$DOCKER_NET" "$NET-university" || { log "reconnect failed"; exit 1; }
T_RECON="$(now)"; log "reconnected at $T_RECON"
agree() { local a b c; a="$(gx university 'eth.getBlock("latest").hash' | tr -d '"')"; b="$(gx ministry 'eth.getBlock("latest").hash' | tr -d '"')"; c="$(gx verifier 'eth.getBlock("latest").hash' | tr -d '"')"; [[ "$a" == "$b" && "$b" == "$c" && -n "$a" ]]; }
CONV="$(time_until 300 agree)"; log "all 3 nodes on the same head after (real seconds from the reconnect): $CONV"
echo "convergence_s=$CONV" > "$OUT/times.txt"
sleep 15; state after-reconnect

# which branch won? compare the recorded side blocks with the canonical chain now
node -e '
  const fs=require("fs"),{execSync}=require("child_process");
  const [out,net]=process.argv.slice(1);
  const gx=(n,js)=>execSync(`docker exec ${net}-${n} geth attach --exec ${JSON.stringify(js)} /data/geth.ipc`,{encoding:"utf8"}).trim().replace(/^"|"$/g,"");
  const sides={university:JSON.parse(fs.readFileSync(out+"/side-university-blocks.json","utf8")),ministry:JSON.parse(fs.readFileSync(out+"/side-ministry-blocks.json","utf8"))};
  const res={};
  for(const [s,blocks] of Object.entries(sides)){
    const canon=blocks.filter(b=>gx("verifier","eth.getBlock("+b.number+").hash")===b.hash);
    res[s]={produced:blocks.length,stillCanonical:canon.length,dropped:blocks.length-canon.length,droppedBlocks:blocks.filter(b=>!canon.includes(b)).map(b=>b.number+":"+b.hash.slice(0,12))};
  }
  const tx=JSON.parse(fs.readFileSync(out+"/transactions.json","utf8"));
  res.transactions={};
  for(const [k,t] of Object.entries(tx)){
    const r=JSON.parse(gx("verifier","var r=eth.getTransactionReceipt(\""+t.hash+"\"),x=eth.getTransaction(\""+t.hash+"\"); JSON.stringify({receiptBlock:r?r.blockNumber:null,known:x!=null,pendingInPool:x!=null&&x.blockNumber==null})").replace(/\\"/g,"\""));
    res.transactions[k]={hash:t.hash,from:t.from,nonce:t.nonce,...r};
  }
  res.head=gx("verifier","eth.blockNumber");
  fs.writeFileSync(out+"/analysis.json",JSON.stringify(res,null,2)+"\n"); console.log(JSON.stringify(res,null,2));
' "$OUT" "$NET" | tee -a "$EVENTS"
wait_ok || exit 1
state after-recovery
save_logs "$SINCE"
for n in "${NODES[@]}"; do log "reorg lines in $NET-$n log: $(grep -c 'Chain reorg detected' "$OUT/log-$n.txt")"; done
log "TESTS c+d done"
[[ "$CONV" != "timeout" ]]
