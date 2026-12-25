// Command-line helpers for the issuance and verification scripts: arguments, network context, owner keys.
// The scripts run with plain node (not `hardhat run`, which cannot pass arguments):
//   node scripts/issue.js <pdf> --network pow|clique|localhost
// Transactions go to the University node, reads of verify-proof go to the RPC filter of the Verifier.
const fs = require("fs");
const path = require("path");
const { JsonRpcProvider, Contract, getAddress } = require("ethers");
const { REGISTRY_ABI, MULTISIG_ABI } = require("../../merkle/abi");
const lib = require("../../merkle/lib");

const ROOT = path.join(__dirname, "..", "..");
const networks = require("../../config/networks.json");
const accounts = require("../../config/accounts.json");
const { getWallet } = require("../../config/load-keys");

const LIVE = ["pow", "clique"];
// A local `npx hardhat node` has no filter: reads and writes use the same node.
const LOCAL = { chainId: 31337, university: "http://127.0.0.1:8545", verifierFilter: "http://127.0.0.1:8545" };
// Blocks to wait on pow/clique before trusting a transaction: neither network has finality (GUIDE D10).
const CONFIRMATIONS = 3;
// Owner names, in the order of the test signers used by scripts/deploy.js on localhost.
const OWNERS = ["ministry-admin", "ministry-2", "ministry-3", "university-issuer", "university-2", "university-3"];
const UNIVERSITY_OWNERS = OWNERS.slice(3);

/**
 * Minimal argument parser. `flags` lists the options that take a value; `booleans` those that do not.
 * Returns { _: [positional...], <flag>: value }. Unknown options are an error.
 */
function parseArgs(argv, { flags = [], booleans = [] } = {}) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) { out._.push(a); continue; }
    const name = a.slice(2);
    if (booleans.includes(name)) { out[name] = true; continue; }
    if (!flags.includes(name)) throw new UsageError(`unknown option ${a}`);
    if (i + 1 >= argv.length || argv[i + 1].startsWith("--")) throw new UsageError(`${a} needs a value`);
    out[name] = argv[++i];
  }
  return out;
}

class UsageError extends Error {}

function networkConfig(net) {
  if (LIVE.includes(net)) return networks[net];
  if (net === "localhost") return LOCAL;
  throw new UsageError(`--network must be pow, clique or localhost (got ${net === undefined ? "nothing" : net})`);
}

/** deployments/<net>.json, or a clear error. */
function loadDeployment(net) {
  const file = path.join(ROOT, "deployments", `${net}.json`);
  if (!fs.existsSync(file)) {
    const how = net === "localhost" ? "npx hardhat node, then npx hardhat run scripts/deploy.js --network localhost" : "scripts/deploy.js";
    throw new Error(`deployments/${net}.json not found: deploy first (${how}).`);
  }
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

/**
 * Everything the scripts need for one network.
 * @param read true: use the RPC filter of the Verifier (read only); false: the University node.
 */
async function makeContext(net, { read = false } = {}) {
  const conf = networkConfig(net);
  const deployment = loadDeployment(net);
  if (deployment.chainId !== conf.chainId) {
    throw new Error(`deployments/${net}.json says chainId ${deployment.chainId}, config/networks.json says ${conf.chainId}.`);
  }
  const url = read ? conf.verifierFilter : conf.university;
  const provider = new JsonRpcProvider(url, conf.chainId, { staticNetwork: true });
  let nodeChain;
  try {
    nodeChain = Number(await provider.send("eth_chainId", []));
  } catch (e) {
    provider.destroy();
    const err = new Error(`${lib.explainError(e).message} (${url})`);
    err.kind = "network";
    throw err;
  }
  if (nodeChain !== conf.chainId) {
    provider.destroy();
    throw new Error(`The node at ${url} is on chainId ${nodeChain}, expected ${conf.chainId} for ${net}.`);
  }
  // Owner names for the messages: config/accounts.json, or the test accounts of the local node.
  const names = Object.fromEntries(Object.entries(accounts).map(([n, a]) => [a.toLowerCase(), n]));
  if (net === "localhost" && !read) {
    const local = await provider.send("eth_accounts", []);
    OWNERS.forEach((n, i) => local[i] && (names[local[i].toLowerCase()] = n));
  }
  return {
    net,
    url,
    chainId: conf.chainId,
    deployment,
    provider,
    registry: new Contract(deployment.address, REGISTRY_ABI, provider),
    multisig: new Contract(deployment.universityMultisig, MULTISIG_ABI, provider),
    confirmations: LIVE.includes(net) ? CONFIRMATIONS : 1,
    proofsRoot: path.join(ROOT, "samples", "proofs", net),
    log: (...a) => console.log(...a),
    nameOf: (a) => names[String(a).toLowerCase()] || a,
  };
}

/** The signer of a University owner, picked by NAME (never by position on pow/clique). */
async function ownerSigner(ctx, name) {
  if (!UNIVERSITY_OWNERS.includes(name)) throw new UsageError(`${name} is not a University owner (${UNIVERSITY_OWNERS.join(", ")})`);
  if (ctx.net === "localhost") return ctx.provider.getSigner(OWNERS.indexOf(name));
  const w = getWallet(name, ctx.provider);
  if (!accounts[name] || getAddress(accounts[name]) !== w.address) {
    throw new Error(`The key of ${name} (${w.address}) does not match config/accounts.json.`);
  }
  return w;
}

/** Run a script: plain-words errors, exit code 2 for usage, 3 for network errors, 1 otherwise. */
function run(main, usage) {
  main().then(
    (code) => process.exit(code || 0),
    (e) => {
      if (e instanceof UsageError) {
        console.error(`Error: ${e.message}\n\n${usage}`);
        process.exit(2);
      }
      const kind = e.kind || lib.explainError(e).kind;
      console.error(kind === "network" ? `NETWORK ERROR: ${e.message}` : `Error: ${e.message}`);
      process.exit(kind === "network" ? 3 : 1);
    }
  );
}

/** Print the registry events of an executed proposal. */
function printEvents(events) {
  for (const e of events) {
    if (e.name === "CertificateIssued") console.log(`  CertificateIssued(${e.args.certHash}, issuer ${e.args.issuer})`);
    if (e.name === "BatchIssued") console.log(`  BatchIssued(batch ${e.args.batchId}, root ${e.args.merkleRoot}, ${e.args.size} diplomas, issuer ${e.args.issuer})`);
    if (e.name === "CertificateRevoked") console.log(`  CertificateRevoked(${e.args.certHash}, by ${e.args.revokedBy}, "${e.args.reason}")`);
  }
}

/** Print the outcome of approveProposal. */
function printApproval(res) {
  if (!res.executed) {
    console.log("Approved, but the call has not run yet (fewer than 2 current owners approve it).");
    return;
  }
  console.log(`Executed in block ${res.receipt.blockNumber} (gasUsed ${res.receipt.gasUsed}):`);
  printEvents(res.events);
  if (res.proofs) {
    console.log(`Proofs in ${path.relative(process.cwd(), res.proofs.dir)}: ${res.proofs.written.length} written, ${res.proofs.kept.length} already there`);
  }
}

/**
 * End of a proposing script: approve at once with --approve-with (one machine, demo), or print the
 * command the second owner must run.
 */
async function finishProposal(ctx, args, id, proposerName, checks, nextCommand) {
  const { approveProposal } = require("./issuance");
  const approverName = args["approve-with"];
  if (!approverName) {
    console.log(`\nProposal ${id} waits for a second owner. On the machine of that owner:\n  ${nextCommand}`);
    return;
  }
  if (approverName === proposerName) throw new UsageError("--approve-with must be a different owner than the proposer");
  console.log(`\nApproving now as ${approverName} (--approve-with):`);
  printApproval(await approveProposal(ctx, await ownerSigner(ctx, approverName), id, checks));
}

module.exports = {
  parseArgs,
  UsageError,
  makeContext,
  ownerSigner,
  run,
  printEvents,
  printApproval,
  finishProposal,
  UNIVERSITY_OWNERS,
  ROOT,
};
