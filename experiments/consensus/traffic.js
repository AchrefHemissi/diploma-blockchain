// Background traffic: one small ETH transfer every 3 s, without waiting for the previous one.
// Usage: node experiments/consensus/traffic.js <pow|clique> <seconds>
// Sends from "outsider" through the University RPC. Nonces are counted locally; if a send fails the script
// logs it, re-reads the pending nonce from the node and keeps going. At the end it waits up to 30 s for the
// remaining receipts and prints sent / confirmed / pending / failed.
const path = require("path");
const { JsonRpcProvider, parseEther } = require("ethers");
const { getWallet } = require("../../config/load-keys.js");
const cfg = require("../../config/networks.json");
const accounts = require("../../config/accounts.json");

const INTERVAL_MS = 3000, GRACE_MS = 30_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const [net, secsArg] = process.argv.slice(2);
  const secs = Number(secsArg);
  if (!cfg[net] || !cfg[net].chainId || !(secs > 0)) { console.error("Usage: node traffic.js <pow|clique> <seconds>"); process.exit(2); }
  const probe = new JsonRpcProvider(cfg[net].university);
  const chainId = Number((await probe.getNetwork()).chainId); probe.destroy();
  if (chainId !== cfg[net].chainId) { console.error(`chainId mismatch: node ${chainId}, expected ${cfg[net].chainId}`); process.exit(1); }

  const provider = new JsonRpcProvider(cfg[net].university, cfg[net].chainId, { staticNetwork: true, batchMaxCount: 1 });
  const wallet = getWallet("outsider", provider, path.join(__dirname, "../../keys"));
  const to = accounts["university-issuer"];
  let nonce = await provider.getTransactionCount(wallet.address, "pending");
  let sent = 0, failed = 0;
  const pending = new Map(); // hash -> sent time
  let confirmed = 0;

  async function poll() {
    for (const [h] of [...pending]) {
      try { const r = await provider.getTransactionReceipt(h); if (r) { pending.delete(h); confirmed++; } } catch {}
    }
  }
  console.log(`${net}: one transfer every ${INTERVAL_MS / 1000} s for ${secs} s from ${wallet.address}`);
  const end = Date.now() + secs * 1000;
  let next = Date.now();
  while (Date.now() < end) {
    try {
      const fee = await provider.getFeeData();
      const tx = await wallet.sendTransaction({ to, value: parseEther("0.0001"), nonce, gasLimit: 21000, type: 2, maxFeePerGas: fee.maxFeePerGas, maxPriorityFeePerGas: fee.maxPriorityFeePerGas });
      nonce++; sent++; pending.set(tx.hash, Date.now());
    } catch (e) {
      failed++;
      console.log(`send failed (${(e.shortMessage || e.message).slice(0, 80)}), resyncing nonce`);
      try { nonce = await provider.getTransactionCount(wallet.address, "pending"); } catch {}
    }
    await poll();
    next += INTERVAL_MS;
    await sleep(Math.max(0, next - Date.now()));
  }
  const graceEnd = Date.now() + GRACE_MS;
  while (pending.size > 0 && Date.now() < graceEnd) { await poll(); await sleep(500); }
  console.log(`sent=${sent} confirmed=${confirmed} pending=${pending.size} failed=${failed}`);
  provider.destroy();
  process.exit(0);
}
main().catch((e) => { console.error("error:", e.shortMessage || e.message); process.exit(1); });
