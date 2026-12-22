#!/usr/bin/env bash
# Evidence for README §4.4: queries the 3 Clique nodes at the same instant and prints
# peers, syncing, latest block number and latest block hash. Retries until all three agree
# on number and hash (a new block can arrive between queries), up to 10 attempts.
# When the nodes agree, also prints clique.getSigners() (read once, on the University node),
# with the account name from config/accounts.json. A syncing node shows currentBlock/highestBlock.
# Usage: scripts/snapshot.sh
set -euo pipefail
CLIQUE="$(cd "$(dirname "$0")/.." && pwd)"
NODES=(university ministry verifier)
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
JS='var b=eth.getBlock("latest"),s=eth.syncing; JSON.stringify({peers:admin.peers.length,syncing:s?(s.currentBlock+"/"+s.highestBlock):false,number:b.number,hash:b.hash})'

for attempt in 1 2 3 4 5 6 7 8 9 10; do
  for n in "${NODES[@]}"; do
    docker exec "clique-$n" geth attach --exec "$JS" /data/geth.ipc | tail -1 | sed 's/^"//; s/"$//; s/\\"/"/g' > "$TMP/$n" &
  done
  wait
  SIGNERS="$(docker exec clique-university geth attach --exec 'clique.getSigners().join(",")' /data/geth.ipc | tail -1 | tr -d '"')"
  if node -e '
    const fs=require("fs"),[tmp,dir,attempt,signers,...names]=process.argv.slice(1);
    const acc=require(dir+"/../../config/accounts.json");
    const c=process.stdout.isTTY?{g:"\x1b[32m",r:"\x1b[31m",b:"\x1b[1m",d:"\x1b[2m",x:"\x1b[0m"}:{g:"",r:"",b:"",d:"",x:""};
    const r=names.map(n=>({n,...JSON.parse(fs.readFileSync(tmp+"/"+n,"utf8"))}));
    const same=r.every(x=>x.number===r[0].number&&x.hash===r[0].hash&&x.peers===2&&x.syncing===false);
    const w="-".repeat(100);
    console.log(c.b+"Clique network snapshot"+c.x+"  "+new Date().toISOString().replace("T"," ").slice(0,19)+" UTC  (attempt "+attempt+")");
    console.log(w);
    console.log(c.b+"NODE".padEnd(12)+"PEERS".padEnd(7)+"SYNCING".padEnd(10)+"BLOCK".padEnd(8)+"HASH"+c.x);
    for(const x of r) console.log(x.n.padEnd(12)+String(x.peers).padEnd(7)+String(x.syncing).padEnd(10)+String(x.number).padEnd(8)+x.hash);
    console.log(w);
    if(!same){ console.log(c.r+"✘ nodes differ"+c.x); process.exit(1) }
    console.log(c.g+"✔ OK"+c.x+": same block number and hash on the 3 nodes, 2 peers each, not syncing");
    console.log("\n"+c.b+"clique.getSigners()"+c.x+" ("+signers.split(",").length+" signers)");
    for(const s of signers.split(",")){
      const name=Object.keys(acc).find(k=>acc[k].toLowerCase()===s.toLowerCase())||"unknown";
      console.log("  "+s+"  "+c.d+name+c.x);
    }' "$TMP" "$CLIQUE" "$attempt" "$SIGNERS" "${NODES[@]}"; then
    exit 0
  fi
  sleep 1
done
echo "FAIL: nodes did not agree after 10 attempts" >&2; exit 1
