// Confirmation delay: time from sending a transaction to its receipt.
// Usage: node experiments/consensus/confirmation.js <pow|clique> [count=10] [--run=N] [--pause=MAX_SECONDS]
// Sends `count` small ETH transfers from the "outsider" account through the University RPC, one after
// another, and polls for the receipt every 100 ms (ethers' default 4 s polling would distort a 1 to 5 s delay).
// Between two transfers it waits a random 0..pause seconds (default 5): without it every send would happen
// right after a block, which biases Clique (period 5 s) towards the full period.
// Timing: the timeout and the duration follow the monotonic timer (performance.now), which a clock step cannot
// disturb: in WSL2 the real-time clock was seen to jump forward by about 6 minutes in the middle of a wait, which made
// Date.now() declare a false timeout (run 5 of the PoW campaign). The duration in confirm_ms is the Date.now()
// difference (real time; the monotonic timer runs about 3% fast, see experiments/conditions.md), unless the two
// disagree by more than 10%: then the row is flagged "clock-step" and confirm_ms is the monotonic value.
// Prints mean, sample std, min and max; every transaction goes to results/confirmation-<net>[-runN]-<time>.csv
// and one summary row to results/confirmation-summary.csv.
const fs = require("fs");
const path = require("path");
const { JsonRpcProvider, parseEther } = require("ethers");
const { getWallet } = require("../../config/load-keys.js");
const cfg = require("../../config/networks.json");
const accounts = require("../../config/accounts.json");

const POLL_MS = 100, TIMEOUT_MS = 120_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const args = process.argv.slice(2);
  const opt = (n, d) => { const a = args.find((x) => x.startsWith(`--${n}=`)); return a ? a.split("=")[1] : d; };
  const [net, countArg] = args.filter((a) => !a.startsWith("--"));
  if (!cfg[net] || !cfg[net].chainId) { console.error("Usage: node confirmation.js <pow|clique> [count=10] [--run=N] [--pause=SECONDS]"); process.exit(2); }
  const count = countArg ? parseInt(countArg, 10) : 10;
  const run = opt("run", ""), pauseMax = Number(opt("pause", 5)) * 1000;
  if (!(count >= 1)) { console.error("count must be >= 1"); process.exit(2); }

  const provider = new JsonRpcProvider(cfg[net].university, cfg[net].chainId, { staticNetwork: true, batchMaxCount: 1, pollingInterval: POLL_MS });
  provider.pollingInterval = POLL_MS;
  const chainId = Number((await (new JsonRpcProvider(cfg[net].university)).getNetwork()).chainId);
  if (chainId !== cfg[net].chainId) { console.error(`chainId mismatch: node ${chainId}, expected ${cfg[net].chainId}`); process.exit(1); }

  const wallet = getWallet("outsider", provider, path.join(__dirname, "../../keys"));
  const to = accounts["university-issuer"];
  const fee = await provider.getFeeData();
  let nonce = await provider.getTransactionCount(wallet.address, "pending");
  console.log(`${net}: ${count} transfers of 0.001 ETH from outsider ${wallet.address} to ${to}, receipt polling every ${POLL_MS} ms`);

  const rows = [];
  for (let i = 1; i <= count; i++) {
    const sendUtc = new Date().toISOString();
    const t0 = Date.now(), m0 = performance.now();
    let row = { i, send_utc: sendUtc, hash: "", block: "", ms: "", status: "", mono: "", flag: "" };
    try {
      const tx = await wallet.sendTransaction({ to, value: parseEther("0.001"), nonce, gasLimit: 21000, type: 2, maxFeePerGas: fee.maxFeePerGas, maxPriorityFeePerGas: fee.maxPriorityFeePerGas });
      nonce++;
      row.hash = tx.hash;
      let receipt = null;
      while (!receipt && performance.now() - m0 < TIMEOUT_MS) {
        receipt = await provider.getTransactionReceipt(tx.hash);
        if (!receipt) await sleep(POLL_MS);
      }
      const dateMs = Date.now() - t0, monoMs = performance.now() - m0;
      const step = Math.abs(dateMs - monoMs) > 0.1 * monoMs;
      if (receipt) { row = { ...row, block: receipt.blockNumber, ms: (step ? monoMs : dateMs).toFixed(0), mono: monoMs.toFixed(0), flag: step ? "clock-step" : "", status: receipt.status === 1 ? "ok" : "reverted" }; }
      else row.status = "timeout";
    } catch (e) {
      row.status = "send-failed: " + (e.shortMessage || e.message).replace(/[,\n]/g, " ").slice(0, 80);
      nonce = await provider.getTransactionCount(wallet.address, "pending");
    }
    rows.push(row);
    console.log(`  #${i} ${row.status.padEnd(8)} ${row.ms ? row.ms + " ms" : ""} ${row.block ? "block " + row.block : ""}`);
    if (i < count) await sleep(Math.random() * pauseMax);
  }

  const ok = rows.filter((r) => r.status === "ok").map((r) => Number(r.ms));
  const mean = ok.reduce((a, b) => a + b, 0) / ok.length;
  const std = ok.length > 1 ? Math.sqrt(ok.reduce((a, x) => a + (x - mean) ** 2, 0) / (ok.length - 1)) : 0;
  if (ok.length === 0) { console.error("no transaction was confirmed"); }
  else console.log(`confirmed ${ok.length}/${count}: mean=${mean.toFixed(0)} ms  std=${std.toFixed(0)} ms  min=${Math.min(...ok)} ms  max=${Math.max(...ok)} ms`);

  const dir = path.join(__dirname, "results"); fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  const raw = path.join(dir, `confirmation-${net}${run ? "-run" + run : ""}-${stamp}.csv`);
  fs.writeFileSync(raw, "i,send_utc,hash,block,confirm_ms,status,confirm_mono_ms,clock_flag\n" + rows.map((r) => [r.i, r.send_utc, r.hash, r.block, r.ms, r.status, r.mono, r.flag].join(",")).join("\n") + "\n");
  const sum = path.join(dir, "confirmation-summary.csv");
  if (!fs.existsSync(sum)) fs.writeFileSync(sum, "utc_time,run,network,count,confirmed,mean_ms,std_ms,min_ms,max_ms\n");
  fs.appendFileSync(sum, [new Date().toISOString(), run, net, count, ok.length, ok.length ? mean.toFixed(0) : "", ok.length ? std.toFixed(0) : "", ok.length ? Math.min(...ok) : "", ok.length ? Math.max(...ok) : ""].join(",") + "\n");
  console.log("raw: " + raw);
  provider.destroy();
  process.exit(ok.length === count ? 0 : 1);
}
main().catch((e) => { console.error("error:", e.shortMessage || e.message); process.exit(1); });
