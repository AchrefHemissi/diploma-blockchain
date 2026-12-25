// Gas cost of issuing and revoking diplomas (README section 10.2). Only gasUsed from real receipts is recorded.
//
//   npx hardhat run experiments/gas/measure.js                    # Hardhat network, full campaign (about 1 min)
//   npx hardhat run experiments/gas/measure.js --network clique   # short check on Clique (University RPC)
//
// Hardhat: for N in 1, 10, 50, 100 and 10 runs, each case on a NEW contract with NEW random 32-byte hashes:
//   one-by-one : N x issue(); then revoke() of one diploma
//   batch      : issueBatch() twice (the first batch of a contract costs more: batchCount goes 0 -> 1), verifyBatch
//                of one proof, then revokeFromBatch() of that diploma (reason identical to revoke())
// Clique: ONE separate test registry (never deployments/<net>.json): 1 issue, 10 issues, a batch of 10, a batch of 100.
//   Its address goes to results/clique-test-registry.json. The official contract is only read (batchCount()).
// Output: results/gas-<network>.csv, one row per transaction.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const hre = require("hardhat");
const { StandardMerkleTree } = require("@openzeppelin/merkle-tree");
const { getWallet } = require("../../config/load-keys");
const accounts = require("../../config/accounts.json");

const RES = path.join(__dirname, "results");
const SIZES = [1, 10, 50, 100];
const RUNS = 10;
const REASON = "diploma withdrawn";           // same reason for revoke() and revokeFromBatch()
const ADMIN_DELAY = 2 * 24 * 3600;            // as scripts/deploy.js
const rows = [];
const HEADER = "network,tx_type,N,run,index,gasUsed,proof_len";

const randomHashes = (n) => Array.from({ length: n }, () => "0x" + crypto.randomBytes(32).toString("hex"));
function record(network, type, N, run, index, receipt, proofLen = "") {
  if (!receipt || receipt.status !== 1) throw new Error(`${type} N=${N} run=${run}: transaction failed`);
  rows.push([network, type, N, run, index, receipt.gasUsed.toString(), proofLen].join(","));
  return receipt.gasUsed;
}
const send = async (txPromise, confirmations) => (await txPromise).wait(confirmations);

async function freshRegistry(admin, issuerAddress, confirmations) {
  const registry = await hre.ethers.deployContract("CertificateRegistry", [ADMIN_DELAY], admin);
  await registry.deploymentTransaction().wait(confirmations);
  await send(registry.grantRole(await registry.ISSUER_ROLE(), issuerAddress), confirmations);
  return registry;
}

// one batch of N new hashes: issue it, then check one proof with verifyBatch. Returns what revokeFromBatch needs.
async function doBatch(net, registry, issuer, N, run, type, confirmations) {
  const hashes = randomHashes(N);
  const tree = StandardMerkleTree.of(hashes.map((h) => [h]), ["bytes32"]);
  const receipt = await send(registry.connect(issuer).issueBatch(tree.root, N), confirmations);
  const batchId = await registry.batchCount();
  const target = hashes[Math.floor(N / 2)];
  const proof = tree.getProof([target]);
  if (!StandardMerkleTree.verify(tree.root, ["bytes32"], [target], proof)) throw new Error("local proof check failed");
  const [status] = await registry.verifyBatch(batchId, target, proof);
  if (status !== 1n) throw new Error(`verifyBatch(${N}) status ${status}, expected 1 (Valid)`);
  record(net, type, N, run, 0, receipt, proof.length);
  return { batchId, target, proof };
}

async function hardhatCampaign() {
  const [admin, issuer] = await hre.ethers.getSigners();
  const net = "hardhat";
  for (const N of SIZES) {
    for (let run = 1; run <= RUNS; run++) {
      // a) one by one
      let reg = await freshRegistry(admin, issuer.address, 1);
      const hashes = randomHashes(N);
      for (let i = 0; i < N; i++) record(net, "issue", N, run, i, await send(reg.connect(issuer).issue(hashes[i]), 1));
      record(net, "revoke", N, run, 0, await send(reg.connect(issuer).revoke(hashes[Math.floor(N / 2)], REASON), 1));
      // b) one batch: the first batch of a new contract, then a second one
      reg = await freshRegistry(admin, issuer.address, 1);
      const first = await doBatch(net, reg, issuer, N, run, "issueBatch_first", 1);
      record(net, "revokeFromBatch", N, run, 0,
        await send(reg.connect(issuer).revokeFromBatch(first.batchId, first.target, first.proof, REASON), 1), first.proof.length);
      await doBatch(net, reg, issuer, N, run, "issueBatch_second", 1);
    }
    console.log(`hardhat N=${N}: ${RUNS} runs done`);
  }
}

async function cliqueCheck() {
  const { ethers } = hre, net = "clique", conf = 1;
  const admin = getWallet("ministry-admin", ethers.provider), issuer = getWallet("university-issuer", ethers.provider);
  if (admin.address.toLowerCase() !== accounts["ministry-admin"].toLowerCase() ||
      issuer.address.toLowerCase() !== accounts["university-issuer"].toLowerCase()) throw new Error("keys do not match config/accounts.json");
  const official = require("../../deployments/clique.json");
  const readOfficial = async () => (await ethers.getContractAt("CertificateRegistry", official.address)).batchCount();
  console.log(`official contract ${official.address}: batchCount before = ${await readOfficial()}`);

  const registry = await ethers.deployContract("CertificateRegistry", [ADMIN_DELAY], admin);
  const dep = await registry.deploymentTransaction().wait(conf);
  const grant = await send(registry.grantRole(await registry.ISSUER_ROLE(), issuer.address), conf);
  const address = await registry.getAddress();
  console.log(`separate test registry ${address} (block ${dep.blockNumber})`);
  const [h1] = randomHashes(1), ten = randomHashes(10);
  record(net, "issue", 1, 1, 0, await send(registry.connect(issuer).issue(h1), conf));
  for (let i = 0; i < 10; i++) record(net, "issue", 10, 1, i, await send(registry.connect(issuer).issue(ten[i]), conf));
  await doBatch(net, registry, issuer, 10, 1, "issueBatch_first", conf);    // batchCount 0 -> 1
  await doBatch(net, registry, issuer, 100, 1, "issueBatch_second", conf);  // batchCount 1 -> 2
  const after = await readOfficial();
  console.log(`official contract batchCount after = ${after}`);
  if (after !== 0n) throw new Error("official contract batchCount is not 0");
  fs.writeFileSync(path.join(RES, "clique-test-registry.json"), JSON.stringify({
    network: net, chainId: 43, address, deployer: admin.address, deployBlock: dep.blockNumber, deployGas: dep.gasUsed.toString(),
    grantIssuerBlock: grant.blockNumber, grantIssuerGas: grant.gasUsed.toString(), measuredAt: new Date().toISOString(),
    note: "Separate test registry for the gas check. Not the official contract of deployments/clique.json.",
  }, null, 2) + "\n");
}

async function main() {
  fs.mkdirSync(RES, { recursive: true });
  const net = hre.network.name;
  const file = path.join(RES, `gas-${net}.csv`);
  if (fs.existsSync(file)) throw new Error(`${path.relative(process.cwd(), file)} exists: results are never overwritten`);
  if (net === "hardhat") await hardhatCampaign();
  else if (net === "clique") await cliqueCheck();
  else throw new Error("use --network hardhat (default) or clique");
  fs.writeFileSync(file, HEADER + "\n" + rows.join("\n") + "\n");
  console.log(`${rows.length} rows -> ${path.relative(process.cwd(), file)}`);
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
