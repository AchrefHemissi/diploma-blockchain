#!/usr/bin/env bash
# Writes block 0 (genesis.json) into the data folder of each Clique node.
# Usage: scripts/init.sh [--force]    (--force wipes existing chain data)
set -euo pipefail

CLIQUE="$(cd "$(dirname "$0")/.." && pwd)"
IMAGE="ethereum/client-go:v1.11.6"
NODES=(university ministry verifier)

command -v docker >/dev/null || { echo "docker not found" >&2; exit 1; }

if [[ "${1:-}" != "--force" ]]; then
  for n in "${NODES[@]}"; do
    if [[ -d "$CLIQUE/data/$n/geth" ]]; then
      echo "Node '$n' is already initialised. Re-run with --force to wipe the chain." >&2
      exit 1
    fi
  done
fi

for n in "${NODES[@]}"; do
  rm -rf "${CLIQUE:?}/data/$n"
  mkdir -p "$CLIQUE/data/$n"
  docker run --rm --user "$(id -u):$(id -g)" \
    -v "$CLIQUE/data/$n:/data" -v "$CLIQUE/genesis.json:/genesis.json:ro" \
    "$IMAGE" --datadir /data init /genesis.json 2>&1 | grep -E "Successfully wrote genesis state.*chaindata|Fatal" \
    | sed "s/^/[$n] /"
done
echo "done"
