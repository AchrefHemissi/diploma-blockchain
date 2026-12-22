// Block-time statistics of a running network.
// Usage: node experiments/consensus/block-time.js <pow|clique> [blocks=100]
// Reads the last N+1 blocks (block 0 excluded: its timestamp is 0), prints count, mean, sample standard
// deviation, min and max of the timestamp gaps, and the difficulty at the start and end of the window.
// Appends one row to results/block-time.csv.
const fs = require("fs");
const path = require("path");
const { JsonRpcProvider } = require("ethers");
const cfg = require("../../config/networks.json");

async function main() {
  const [net, nArg] = process.argv.slice(2);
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

  const csv = path.join(__dirname, "results", "block-time.csv");
  fs.mkdirSync(path.dirname(csv), { recursive: true });
  if (!fs.existsSync(csv)) fs.writeFileSync(csv, "utc_time,network,first_block,last_block,gaps,mean_s,std_s,min_s,max_s,difficulty_start,difficulty_end\n");
  fs.appendFileSync(csv, [new Date().toISOString(), net, first, head, gaps.length, mean.toFixed(3), std.toFixed(3), min, max, d0, d1].join(",") + "\n");
  provider.destroy();
}
main().catch((e) => { console.error("error:", e.shortMessage || e.message); process.exit(1); });
