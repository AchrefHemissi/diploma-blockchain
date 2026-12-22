#!/usr/bin/env bash
# Starts the 3 Clique nodes. University and Ministry unlock their signer key (keys/<name>-signer);
# the Verifier gets no key.
set -euo pipefail
CLIQUE="$(cd "$(dirname "$0")/.." && pwd)"
ACCOUNTS="$CLIQUE/../../config/accounts.json"
KEYS="$CLIQUE/../../keys"

[[ -f "$ACCOUNTS" ]] || { echo "config/accounts.json not found (run the key setup first)" >&2; exit 1; }
for s in university-signer ministry-signer; do
  ls "$KEYS/$s"/UTC--* >/dev/null 2>&1 || { echo "keys/$s missing (no keystore file): create the signer keys first" >&2; exit 1; }
  [[ -f "$KEYS/$s/password.txt" ]] || { echo "keys/$s/password.txt missing" >&2; exit 1; }
done
[[ -d "$CLIQUE/data/university/geth" ]] || { echo "Not initialised: run scripts/init.sh first" >&2; exit 1; }

read_addr() { node -e 'const a=require(process.argv[1])[process.argv[2]]; if(!a){process.exit(1)} console.log(a)' "$ACCOUNTS" "$1"; }
export UNIVERSITY_SIGNER="$(read_addr university-signer)" || { echo "university-signer missing in config/accounts.json" >&2; exit 1; }
export MINISTRY_SIGNER="$(read_addr ministry-signer)" || { echo "ministry-signer missing in config/accounts.json" >&2; exit 1; }
export LOCAL_UID="$(id -u)" LOCAL_GID="$(id -g)"

docker compose -f "$CLIQUE/docker-compose.yml" up -d --build   # --build: pick up changes to network/rpc-filter
