#!/usr/bin/env bash
# Creates the 5 project accounts with Geth 1.11.6 (Docker) under ./keys/<name>/ (gitignored)
# and writes their checksummed addresses into config/accounts.json.
# Usage: scripts/create-accounts.sh [--force]
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
KEYS="$ROOT/keys"
IMAGE="ethereum/client-go:v1.11.6"
NAMES=(university-signer ministry-signer university-issuer ministry-admin outsider)
FORCE=0
[[ "${1:-}" == "--force" ]] && FORCE=1

command -v docker >/dev/null || { echo "docker not found" >&2; exit 1; }
command -v openssl >/dev/null || { echo "openssl not found" >&2; exit 1; }
command -v node >/dev/null || { echo "node not found" >&2; exit 1; }

# Refuse to overwrite anything before touching any account.
if [[ $FORCE -eq 0 ]]; then
  for n in "${NAMES[@]}"; do
    if [[ -e "$KEYS/$n" ]]; then
      echo "Account '$n' already exists in keys/. Re-run with --force to overwrite (the old key is lost)." >&2
      exit 1
    fi
  done
fi

mkdir -p "$KEYS"
for n in "${NAMES[@]}"; do
  rm -rf "${KEYS:?}/$n"
  mkdir -p "$KEYS/$n"
  chmod 700 "$KEYS/$n"
  ( umask 077; openssl rand -hex 24 > "$KEYS/$n/password.txt" )
  docker run --rm --user "$(id -u):$(id -g)" -v "$KEYS:/keys" "$IMAGE" \
    account new --keystore "/keys/$n" --password "/keys/$n/password.txt" >/dev/null 2>&1 \
    || { echo "geth failed for $n" >&2; exit 1; }
  echo "created $n"
done

KEYS="$KEYS" ROOT="$ROOT" NAMES="${NAMES[*]}" node -e '
const fs = require("fs"), path = require("path");
const { getAddress } = require("ethers");
const out = {};
for (const n of process.env.NAMES.split(" ")) {
  const dir = path.join(process.env.KEYS, n);
  const f = fs.readdirSync(dir).find((x) => x.startsWith("UTC--"));
  out[n] = getAddress("0x" + JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")).address);
}
fs.writeFileSync(path.join(process.env.ROOT, "config/accounts.json"), JSON.stringify(out, null, 2) + "\n");
console.log(out);
'
