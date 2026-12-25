#!/usr/bin/env bash
# Creates the project accounts with Geth 1.11.6 (Docker) under ./keys/<name>/ (gitignored)
# and writes their checksummed addresses into config/accounts.json.
# Usage: scripts/create-accounts.sh [--force | --missing]
#   (no option)  creates the 5 first accounts; refuses if one already exists.
#   --force      overwrites the 5 first accounts (the old keys are lost). Never use it on a deployed project.
#   --missing    SAFE MODE: creates ONLY the accounts that do not exist yet among the multisig owners
#                (ministry-2, ministry-3, university-2, university-3). It never touches an existing key,
#                keeps every existing address of config/accounts.json unchanged, and adds the new ones.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
KEYS="$ROOT/keys"
IMAGE="ethereum/client-go:v1.11.6"
NAMES=(university-signer ministry-signer university-issuer ministry-admin outsider)
NEW_NAMES=(ministry-2 ministry-3 university-2 university-3)
FORCE=0
MISSING=0
case "${1:-}" in
  --force) FORCE=1 ;;
  --missing) MISSING=1 ;;
  "") ;;
  *) echo "Usage: $0 [--force | --missing]" >&2; exit 2 ;;
esac

command -v docker >/dev/null || { echo "docker not found" >&2; exit 1; }
command -v openssl >/dev/null || { echo "openssl not found" >&2; exit 1; }
command -v node >/dev/null || { echo "node not found" >&2; exit 1; }

if [[ $MISSING -eq 1 ]]; then
  # Safe mode: only the owners that have no key yet. Existing keys and addresses are never touched.
  TODO=()
  for n in "${NEW_NAMES[@]}"; do
    if [[ -e "$KEYS/$n" ]]; then echo "kept $n (already exists)"; else TODO+=("$n"); fi
  done
  mkdir -p "$KEYS"
  for n in "${TODO[@]}"; do
    mkdir -p "$KEYS/$n"
    chmod 700 "$KEYS/$n"
    ( umask 077; openssl rand -hex 24 > "$KEYS/$n/password.txt" )
    docker run --rm --user "$(id -u):$(id -g)" -v "$KEYS:/keys" "$IMAGE" \
      account new --keystore "/keys/$n" --password "/keys/$n/password.txt" >/dev/null 2>&1 \
      || { echo "geth failed for $n" >&2; exit 1; }
    echo "created $n"
  done
  # Add the new addresses; an address already in config/accounts.json is never changed (a mismatch with
  # its keystore stops the script instead).
  KEYS="$KEYS" ROOT="$ROOT" ALL="${NAMES[*]} ${NEW_NAMES[*]}" node -e '
  const fs = require("fs"), path = require("path");
  const { getAddress } = require("ethers");
  const file = path.join(process.env.ROOT, "config/accounts.json");
  const out = JSON.parse(fs.readFileSync(file, "utf8"));
  for (const n of process.env.ALL.split(" ")) {
    const dir = path.join(process.env.KEYS, n);
    if (!fs.existsSync(dir)) continue;
    const f = fs.readdirSync(dir).find((x) => x.startsWith("UTC--"));
    const addr = getAddress("0x" + JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")).address);
    if (out[n] && out[n] !== addr) { console.error(`${n}: config/accounts.json (${out[n]}) does not match its key (${addr}). Nothing changed.`); process.exit(1); }
    out[n] = addr;
  }
  fs.writeFileSync(file, JSON.stringify(out, null, 2) + "\n");
  console.log(out);
  '
  exit 0
fi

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
