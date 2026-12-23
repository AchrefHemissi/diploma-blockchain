// Signs a transfer offline and prints {raw, hash, from, nonce} as JSON. Nothing is sent.
// Usage: node experiments/resilience/signtx.js <pow|clique> <account-name> <nonce> <to-address> [value-ETH=0.001]
// Used by the split test: a disconnected node loses its published port, so the signed transaction is handed to
// the node over its IPC (docker exec ... geth attach), which needs the raw hex.
const path = require("path");
const { Wallet, parseEther, parseUnits } = require("ethers");
const { getWallet } = require("../../config/load-keys.js");
const cfg = require("../../config/networks.json");

(async () => {
  const [net, name, nonce, to, value] = process.argv.slice(2);
  if (!cfg[net] || !name || nonce === undefined || !to) { console.error("Usage: node signtx.js <pow|clique> <account-name> <nonce> <to> [value-ETH]"); process.exit(2); }
  const w = getWallet(name, undefined, path.join(__dirname, "../../keys"));
  const raw = await w.signTransaction({
    type: 2, chainId: cfg[net].chainId, nonce: Number(nonce), to, value: parseEther(value || "0.001"),
    gasLimit: 21000, maxFeePerGas: parseUnits("20", "gwei"), maxPriorityFeePerGas: parseUnits("1", "gwei"),
  });
  const { Transaction } = require("ethers");
  console.log(JSON.stringify({ raw, hash: Transaction.from(raw).hash, from: w.address, nonce: Number(nonce), to }));
})().catch((e) => { console.error("error:", e.shortMessage || e.message); process.exit(1); });
