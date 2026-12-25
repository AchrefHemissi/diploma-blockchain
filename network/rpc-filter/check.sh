#!/usr/bin/env bash
# Live check of the RPC filter (README §4.5).
# Usage: network/rpc-filter/check.sh <pow|clique> [--halt-test]
#   --halt-test (clique only): stops clique-ministry, shows that the chain halts while reads through the
#   filter still work, then restarts it and runs snapshot.sh. It stops a container: use it on purpose.
set -euo pipefail
NET="${1:-}"; FLAG="${2:-}"
[[ "$NET" == "pow" || "$NET" == "clique" ]] || { echo "Usage: $0 <pow|clique> [--halt-test]" >&2; exit 2; }
HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$HERE/../.."
URL="$(node -e 'console.log(require(process.argv[1])[process.argv[2]].verifierFilter)' "$ROOT/config/networks.json" "$NET")"
CHAIN="$(node -e 'console.log(require(process.argv[1])[process.argv[2]].chainId)' "$ROOT/config/networks.json" "$NET")"
FAIL=0
# Once deployed, the filter only lets eth_call reach the CertificateRegistry (ALLOWED_CALL_TO, set by start.sh).
DEPLOYMENT="$ROOT/deployments/$NET.json"
REGISTRY=""; [[ -f "$DEPLOYMENT" ]] && REGISTRY="$(node -e 'console.log(require(process.argv[1]).address)' "$DEPLOYMENT")"
if [[ -n "$REGISTRY" ]]; then   # batchCount() on the registry: a 32-byte answer
  READ="{\"jsonrpc\":\"2.0\",\"id\":3,\"method\":\"eth_call\",\"params\":[{\"to\":\"$REGISTRY\",\"data\":\"0x06f13056\"},\"latest\"]}"
  READ_OK='"result":"0x[0-9a-f]{64}"'
else                            # no contract yet: an address with no code answers 0x
  READ='{"jsonrpc":"2.0","id":3,"method":"eth_call","params":[{"to":"0x1111111111111111111111111111111111111111","data":"0x"},"latest"]}'
  READ_OK='"result":"0x"'
fi
rpc() { curl -s --max-time 15 -X POST -H 'Content-Type: application/json' --data "$1" "$URL"; }
ok()   { echo "  PASS  $1"; }
bad()  { echo "  FAIL  $1"; FAIL=1; }

echo "RPC filter check: $NET, $URL (expected chainId $CHAIN)"
echo "Allowed methods:"
R="$(rpc '{"jsonrpc":"2.0","id":1,"method":"eth_blockNumber","params":[]}')"; echo "  eth_blockNumber -> $R"
[[ "$R" == *'"result":"0x'* ]] && ok eth_blockNumber || bad eth_blockNumber
R="$(rpc '{"jsonrpc":"2.0","id":2,"method":"eth_chainId","params":[]}')"; echo "  eth_chainId     -> $R"
[[ "$(node -e 'console.log(parseInt(JSON.parse(process.argv[1]).result,16))' "$R")" == "$CHAIN" ]] && ok "eth_chainId = $CHAIN" || bad eth_chainId
R="$(rpc "$READ")"; echo "  eth_call        -> $R"
[[ "$R" =~ $READ_OK ]] && ok "eth_call to ${REGISTRY:-an address with no code}" || bad eth_call
if [[ -n "$REGISTRY" ]]; then
  R="$(rpc '{"jsonrpc":"2.0","id":4,"method":"eth_call","params":[{"to":"0x1111111111111111111111111111111111111111","data":"0x"},"latest"]}')"; echo "  eth_call other  -> $R"
  [[ "$R" == *'-32602'* ]] && ok "eth_call to another address rejected (-32602)" || bad "eth_call to another address NOT rejected"
fi

echo "Rejected methods (must be refused by the filter, error -32601):"
for M in eth_sendTransaction eth_sign admin_peers personal_unlockAccount miner_stop; do
  R="$(rpc "{\"jsonrpc\":\"2.0\",\"id\":9,\"method\":\"$M\",\"params\":[]}")"; echo "  $M -> $R"
  [[ "$R" == *'-32601'* ]] && ok "$M rejected" || bad "$M NOT rejected"
done

echo "Bypass attempts (extra key 'Method': Geth's JSON decoder is case-insensitive; harmless blocked method web3_clientVersion):"
R="$(rpc '{"jsonrpc":"2.0","id":1,"method":"eth_call","Method":"web3_clientVersion","params":[]}')"; echo "  single -> $R"
[[ "$R" != *Geth/* ]] && ok "single call: extra key did not run web3_clientVersion" || bad "BYPASS: web3_clientVersion executed"
R="$(rpc '[{"jsonrpc":"2.0","id":1,"method":"eth_chainId","Method":"web3_clientVersion","params":[]}]')"; echo "  batch  -> $R"
[[ "$R" != *Geth/* ]] && ok "batch: extra key did not run web3_clientVersion" || bad "BYPASS in batch: web3_clientVersion executed"
R="$(rpc '{"jsonrpc":"2.0","id":1,"method":"eth_call","params":{"to":"0x1"}}')"; echo "  params not an array -> $R"
[[ "$R" == *'-32600'* ]] && ok "params must be an array (-32600)" || bad "non-array params accepted"

echo "ethers v6 JsonRpcProvider through the filter:"
OUT="$(cd "$ROOT" && node -e '
  const {JsonRpcProvider}=require("ethers");
  const p=new JsonRpcProvider(process.argv[1]);
  p.getBlockNumber().then(async n=>{const net=await p.getNetwork();console.log("block "+n+", chainId "+net.chainId);p.destroy()}).catch(e=>{console.error(e.message);process.exit(1)})' "$URL" 2>&1)" \
  && { echo "  $OUT"; ok "ethers getBlockNumber/getNetwork"; } || { echo "  $OUT"; bad "ethers provider"; }

if [[ "$FLAG" == "--halt-test" ]]; then
  [[ "$NET" == "clique" ]] || { echo "--halt-test is for clique only" >&2; exit 2; }
  bn() { node -e 'console.log(parseInt(JSON.parse(process.argv[1]).result,16))' "$(rpc '{"jsonrpc":"2.0","id":1,"method":"eth_blockNumber","params":[]}')"; }
  echo "Halt test: stopping clique-ministry (2 signers: the chain should stall)"
  echo "  block before stop (via filter): $(bn)"
  docker stop clique-ministry >/dev/null
  sleep 15; B1="$(bn)"; echo "  block 15 s after stop:           $B1  (University may sign one last block)"
  sleep 25; B2="$(bn)"; echo "  block 40 s after stop:           $B2"
  [[ "$B1" == "$B2" ]] && ok "chain halted (no new block in 25 s)" || bad "chain still advancing"
  R="$(rpc "$READ")"
  [[ "$R" =~ $READ_OK ]] && ok "reads through the filter still work while halted" || bad "read failed while halted"
  docker start clique-ministry >/dev/null
  echo "  clique-ministry restarted, waiting 30 s"; sleep 30
  echo "  block after restart: $(bn)"
  "$ROOT/network/clique/scripts/snapshot.sh" || bad "snapshot after restart"
fi

[[ $FAIL -eq 0 ]] && echo "ALL CHECKS PASSED" || { echo "SOME CHECKS FAILED"; exit 1; }
