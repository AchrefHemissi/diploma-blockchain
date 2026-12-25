#!/usr/bin/env bash
# Starts the 3 PoW nodes. Mining rewards go to the signer addresses of config/accounts.json.
set -euo pipefail
POW="$(cd "$(dirname "$0")/.." && pwd)"
ACCOUNTS="$POW/../../config/accounts.json"

[[ -d "$POW/data/university/geth" ]] || { echo "Not initialised: run scripts/init.sh first" >&2; exit 1; }

read_addr() { node -e 'const a=require(process.argv[1])[process.argv[2]]; if(!a){process.exit(1)} console.log(a)' "$ACCOUNTS" "$1"; }
export UNIVERSITY_SIGNER="$(read_addr university-signer)" || { echo "university-signer missing in config/accounts.json" >&2; exit 1; }
export MINISTRY_SIGNER="$(read_addr ministry-signer)" || { echo "ministry-signer missing in config/accounts.json" >&2; exit 1; }
export LOCAL_UID="$(id -u)" LOCAL_GID="$(id -g)"
# Once the contract is deployed, the RPC filter only lets eth_call reach the CertificateRegistry
# (ALLOWED_CALL_TO). A REGISTRY_ADDRESS already set in the environment wins.
DEPLOYMENT="$POW/../../deployments/pow.json"
if [[ -z "${REGISTRY_ADDRESS:-}" && -f "$DEPLOYMENT" ]]; then
  export REGISTRY_ADDRESS="$(node -e 'console.log(require(process.argv[1]).address)' "$DEPLOYMENT")"
fi
echo "rpc-filter eth_call target: ${REGISTRY_ADDRESS:-any (contract not deployed yet)}"

docker compose -f "$POW/docker-compose.yml" up -d --build   # --build: pick up changes to network/rpc-filter
