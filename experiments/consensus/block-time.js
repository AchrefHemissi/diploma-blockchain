// Block-time statistics of a running network.
// Usage: node experiments/consensus/block-time.js <pow|clique> [blocks=100] [--wall=SECONDS]
// Two metrics:
//   1. timestamp gaps of the last N blocks (what the chain says; 1 s resolution, set by the block producer);
//   2. wall-clock block time: the head block number is read, the script waits SECONDS (default 30), reads it
//      again, and divides the elapsed real time by the number of new blocks. It also prints how far the latest
//      block timestamp is from this machine's clock (positive = timestamp ahead of real time).
// Reads the last N+1 blocks (block 0 excluded: its timestamp is 0), prints count, mean, sample standard
// deviation, min and max of the timestamp gaps, and the difficulty at the start and end of the window.
// Appends one row to results/block-time.csv.
const fs = require("fs");
const path = require("path");
const { JsonRpcProvider } = require("ethers");
const cfg = require("../../config/networks.json");

async function main() {
  const args = process.argv.slice(2);
  const wallArg = args.find((a) => a.startsWith("--wall="));
  const wallSecs = wallArg ? Number(wallArg.slice(7)) : 30;
  const [net, nArg] = args.filter((a) => !a.startsWith("--"));
  if (!cfg[net] || !cfg[net].university || !cfg[net].chainId) {
    console.error("Usage: node block-time.js <pow|clique> [blocks=100]");
    process.exit(2);
  }
  const N = nArg ? parseInt(nArg, 10) : 100;
  if (!(N >= 2)) { console.error("blocks must be an integer >= 2"); process.exit(2); }

  const provider = new JsonRpcProvider(cfg[net].university, undefined, { staticNetwork: false });
  const chainId = Number((await provider.getNetwork()).chainId);
  if (chainId !== cfg[net].chainId) {
    console.error(`chainId mismatch: node reports ${chainId}, config/networks.json expects ${cfg[net].chainId} for ${net}`);
    process.exit(1);
  }
  // wall-clock metric first, so the timestamp window below ends after it
  const w0 = { t: Date.now(), n: await provider.getBlockNumber() };
  await new Promise((r) => setTimeout(r, wallSecs * 1000));
  const w1 = { t: Date.now(), n: await provider.getBlockNumber() };
  const wallBlocks = w1.n - w0.n, wallElapsed = (w1.t - w0.t) / 1000;
  const wallBT = wallBlocks > 0 ? wallElapsed / wallBlocks : NaN;

  const head = await provider.getBlockNumber();
  const first = head - N;
  if (first < 1) {
    console.error(`Not enough blocks yet: head is ${head}, need at least ${N + 1} (block 0 is excluded). Wait and retry.`);
    process.exit(1);
  }
  const blocks = [];
  for (let i = first; i <= head; i++) blocks.push(await provider.getBlock(i));
  const gaps = blocks.slice(1).map((b, i) => b.timestamp - blocks[i].timestamp);
  const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
  const std = Math.sqrt(gaps.reduce((a, g) => a + (g - mean) ** 2, 0) / (gaps.length - 1));
  const min = Math.min(...gaps), max = Math.max(...gaps);
  const d0 = blocks[0].difficulty, d1 = blocks[blocks.length - 1].difficulty;

  console.log(`network ${net} (chainId ${chainId}), blocks ${first}..${head}`);
  console.log(`gaps n=${gaps.length}  mean=${mean.toFixed(2)} s  std=${std.toFixed(2)} s  min=${min} s  max=${max} s`);
  console.log(`difficulty: start=${d0}  end=${d1}`);
  const lastTs = blocks[blocks.length - 1].timestamp;
  const skew = lastTs - Date.now() / 1000;
  console.log(`wall clock: ${wallBlocks} new blocks in ${wallElapsed.toFixed(1)} s -> ${wallBT.toFixed(2)} s per block`);
  console.log(`latest block timestamp minus this machine's clock: ${skew.toFixed(1)} s (positive = ahead of real time)`);

  const csv = path.join(__dirname, "results", "block-time.csv");
  fs.mkdirSync(path.dirname(csv), { recursive: true });
  if (!fs.existsSync(csv)) fs.writeFileSync(csv, "utc_time,network,first_block,last_block,gaps,mean_s,std_s,min_s,max_s,difficulty_start,difficulty_end,wall_seconds,wall_blocks,wall_block_time_s,latest_ts_minus_clock_s\n");
  fs.appendFileSync(csv, [new Date().toISOString(), net, first, head, gaps.length, mean.toFixed(3), std.toFixed(3), min, max, d0, d1, wallElapsed.toFixed(1), wallBlocks, wallBT.toFixed(3), skew.toFixed(1)].join(",") + "\n");
  provider.destroy();
}
main().catch((e) => { console.error("error:", e.shortMessage || e.message); process.exit(1); });
