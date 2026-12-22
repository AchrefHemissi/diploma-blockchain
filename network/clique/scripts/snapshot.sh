#!/usr/bin/env bash
# Evidence for README §4.4: queries the 3 Clique nodes at the same instant and prints
# peers, syncing, latest block number and latest block hash. Retries until all three agree
# on number and hash (a new block can arrive between queries), up to 10 attempts.
# When the nodes agree, also prints clique.getSigners() (read once, on the University node).
# A syncing node is shown as currentBlock/highestBlock.
# Usage: scripts/snapshot.sh
set -euo pipefail
NODES=(university ministry verifier)
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
JS='var b=eth.getBlock("latest"),s=eth.syncing; JSON.stringify({peers:admin.peers.length,syncing:s?(s.currentBlock+"/"+s.highestBlock):false,number:b.number,hash:b.hash})'

for attempt in 1 2 3 4 5 6 7 8 9 10; do
  for n in "${NODES[@]}"; do
    docker exec "clique-$n" geth attach --exec "$JS" /data/geth.ipc | tail -1 | sed 's/^"//; s/"$//; s/\\"/"/g' > "$TMP/$n" &
  done
  wait
  date -u +"Snapshot at %Y-%m-%d %H:%M:%S UTC (attempt $attempt)"
  node -e '
    const fs=require("fs"),[tmp,...names]=process.argv.slice(1);
    const r=names.map(n=>({n,...JSON.parse(fs.readFileSync(tmp+"/"+n,"utf8"))}));
    for(const x of r) console.log(x.n.padEnd(11),"peers="+x.peers,"syncing="+x.syncing,"block="+x.number,x.hash);
    const same=r.every(x=>x.number===r[0].number&&x.hash===r[0].hash&&x.peers===2&&x.syncing===false);
    process.exit(same?0:1)' "$TMP" "${NODES[@]}" && {
    echo "OK: same block number and hash on the 3 nodes, 2 peers each, not syncing"
    echo "clique.getSigners() = [$(docker exec clique-university geth attach --exec 'clique.getSigners().join(", ")' /data/geth.ipc | tail -1 | tr -d '"')]"
    exit 0
  }
  echo "(blocks differ, retrying)"; sleep 1
done
echo "FAIL: nodes did not agree" >&2; exit 1
