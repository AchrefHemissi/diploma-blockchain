#!/usr/bin/env bash
# Connects the 3 Clique nodes right now with admin.addPeer.
# The enodes are fixed (nodekeys/*.key) and listed in static-nodes.json / config.toml, so these
# files never change. After a restart, Geth reconnects by itself through config.toml.
set -euo pipefail
CLIQUE="$(cd "$(dirname "$0")/.." && pwd)"
NODES=(university ministry verifier)
declare -A ENODE
i=0
for n in "${NODES[@]}"; do
  ENODE[$n]="$(node -e 'console.log(require(process.argv[1])[process.argv[2]])' "$CLIQUE/static-nodes.json" "$i")"
  i=$((i+1))
done

attach() { docker exec "clique-$1" geth attach --exec "$2" /data/geth.ipc; }

for n in "${NODES[@]}"; do
  for m in "${NODES[@]}"; do
    [[ "$n" == "$m" ]] && continue
    attach "$n" "admin.addPeer('${ENODE[$m]}')" >/dev/null
  done
done
sleep 3
for n in "${NODES[@]}"; do
  echo "$n: peers=$(attach "$n" 'admin.peers.length')"
done
