// Block-time statistics of a running network.
// Usage: node experiments/consensus/block-time.js <pow|clique> [blocks=100] [--wall=SECONDS] [--run=N] [--note=TEXT] [--from-block=H]
// Two metrics:
//   1. timestamp gaps of the last N blocks (what the chain says; 1 s resolution, set by the block producer);
//      --from-block=H: never use blocks before H, even if fewer than N blocks remain (at least 10 are needed).
//      A chain that was stopped and restarted has one huge timestamp gap; run-all.sh passes the head of the run.
//   2. wall-clock block time: the head block number is read, the script waits SECONDS (default 30), reads it
//      again, and divides the elapsed time (Date.now and, as a second value, performance.now) by the number of new blocks. It also prints how far the latest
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
  const run = (args.find((a) => a.startsWith("--run=")) || "").slice(6);
  const note = (args.find((a) => a.startsWith("--note=")) || "").slice(7).replace(/,/g, ";");
  const fromBlock = Number((args.find((a) => a.startsWith("--from-block=")) || "=0").split("=")[1]);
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
  const w0 = { t: Date.now(), m: performance.now(), n: await provider.getBlockNumber() };
  await new Promise((r) => setTimeout(r, wallSecs * 1000));
  const w1 = { t: Date.now(), m: performance.now(), n: await provider.getBlockNumber() };
  const wallBlocks = w1.n - w0.n, wallElapsed = (w1.t - w0.t) / 1000;
  const wallBT = wallBlocks > 0 ? wallElapsed / wallBlocks : NaN;
  // second elapsed time from the monotonic timer: in WSL2 Date.now() was seen to advance slower than it
  // (see experiments/conditions.md), so both are recorded
  const monoElapsed = (w1.m - w0.m) / 1000;
  const monoBT = wallBlocks > 0 ? monoElapsed / wallBlocks : NaN;

  const head = await provider.getBlockNumber();
  const minFirst = Math.max(1, fromBlock);
  const first = fromBlock ? Math.max(head - N, minFirst) : head - N;
  const needed = fromBlock ? 10 : N;
  if (first < minFirst || head - first < needed) {
    console.error(`Not enough blocks yet: head is ${head}, window starts at ${Math.max(first, minFirst)}, need at least ${needed + 1} blocks (block 0 is excluded${fromBlock ? ", blocks before --from-block ignored" : ""}). Wait and retry.`);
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
  console.log(`wall clock (Date.now):        ${wallBlocks} new blocks in ${wallElapsed.toFixed(1)} s -> ${wallBT.toFixed(2)} s per block`);
  console.log(`monotonic (performance.now):  ${wallBlocks} new blocks in ${monoElapsed.toFixed(1)} s -> ${monoBT.toFixed(2)} s per block`);
  console.log(`latest block timestamp minus this machine's clock: ${skew.toFixed(1)} s (positive = ahead of real time)`);

  const csv = path.join(__dirname, "results", "block-time.csv");
  fs.mkdirSync(path.dirname(csv), { recursive: true });
  if (!fs.existsSync(csv)) fs.writeFileSync(csv, "utc_time,network,first_block,last_block,gaps,mean_s,std_s,min_s,max_s,difficulty_start,difficulty_end,wall_seconds,wall_blocks,wall_block_time_s,latest_ts_minus_clock_s,run,note,wall_seconds_monotonic,wall_block_time_mono_s\n");
  fs.appendFileSync(csv, [new Date().toISOString(), net, first, head, gaps.length, mean.toFixed(3), std.toFixed(3), min, max, d0, d1, wallElapsed.toFixed(1), wallBlocks, wallBT.toFixed(3), skew.toFixed(1), run, note, monoElapsed.toFixed(1), monoBT.toFixed(3)].join(",") + "\n");
  provider.destroy();
}
main().catch((e) => { console.error("error:", e.shortMessage || e.message); process.exit(1); });
