// Gas cost of issuing and revoking diplomas, version 3 (README section 10.2). Only gasUsed from real receipts is recorded.
//
//   npx hardhat run experiments/gas/measure.js                    # Hardhat network, full campaign
//   npx hardhat run experiments/gas/measure.js --network clique   # short check on Clique (University RPC)
//
// Hardhat: for N in 1, 10, 50, 100 and 10 runs, each case on a NEW contract with NEW random 32-byte hashes, measured two ways:
//   direct   : the issuer account calls the registry itself (comparable with version 2, results/v2/)
//   multisig : the same calls through the University multisig (2 of 3): one proposal per call.
//              propose() by owner 1 and approve() by owner 2 are recorded apart; approve() also runs the call.
//              The very first proposal of a multisig also starts its proposal counter (0 -> 1, about 17,000 gas more), so
//              each new multisig first runs one warm-up proposal (an issue() of a random hash, tx_type "warmup", kept in
//              the csv but not in the tables). All measured proposals are therefore the usual (steady state) ones.
//   one by one : N x issue(); then revoke() of one diploma
//   batch      : issueBatch() twice (the first batch of a contract costs more: batchCount goes 0 -> 1), verifyBatch
//                of one proof, then revokeFromBatch() of that diploma (reason identical to revoke(): "withdrawn")
// The registry admin is a plain account here (setup only): the admin is not part of what is measured.
// Clique: SEPARATE test contracts (a multisig and a registry, never deployments/<net>.json), through the multisig:
//   1 issue, a batch of 10 and a batch of 100. Their addresses go to results/clique-test-contracts.json.
//   The official registry is only read (batchCount() must still be 0).
// Output: results/gas-<network>.csv, one row per transaction.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const hre = require("hardhat");
const { StandardMerkleTree } = require("@openzeppelin/merkle-tree");
const { getWallet } = require("../../config/load-keys");
const accounts = require("../../config/accounts.json");
const { encodeCall, propose, approve } = require("../../scripts/lib/multisig");

const RES = path.join(__dirname, "results");
const SIZES = [1, 10, 50, 100];
const RUNS = 10;
const REASON = "withdrawn";                   // same reason for revoke() and revokeFromBatch(): one of the 4 allowed codes
const ADMIN_DELAY = 3 * 24 * 3600;            // as scripts/deploy.js
const rows = [];
const HEADER = "network,mode,tx_type,step,N,run,index,gasUsed,proof_len";

const randomHashes = (n) => Array.from({ length: n }, () => "0x" + crypto.randomBytes(32).toString("hex"));
function record(network, mode, type, step, N, run, index, receipt, proofLen = "") {
  if (!receipt || receipt.status !== 1) throw new Error(`${type} N=${N} run=${run}: transaction failed`);
  rows.push([network, mode, type, step, N, run, index, receipt.gasUsed.toString(), proofLen].join(","));
}
const send = async (txPromise, confirmations) => (await txPromise).wait(confirmations);

/**
 * A fresh registry and the way to call it. `owners` = [proposer, approver, third] of the University multisig.
 * direct   -> actor(fn, args, meta) sends the transaction from `issuer`.
 * multisig -> actor(fn, args, meta) = propose (owner 1) + approve (owner 2), both recorded.
 */
async function freshCase({ net, mode, admin, issuer, owners, conf, N, run }) {
  const { ethers } = hre;
  let ms = null, issuerAddress = issuer.address;
  if (mode === "multisig") {
    ms = await ethers.deployContract("MultiSig", [owners.map((o) => o.address)], admin);
    await ms.deploymentTransaction().wait(conf);
    issuerAddress = await ms.getAddress();
  }
  const registry = await ethers.deployContract("CertificateRegistry", [ADMIN_DELAY, admin.address], admin);
  await registry.deploymentTransaction().wait(conf);
  await send(registry.connect(admin).grantRole(await registry.ISSUER_ROLE(), issuerAddress), conf);
  const regAddr = await registry.getAddress();

  const actor = async (fn, args, { type, N, run, index = 0, proofLen = "" }) => {
    if (mode === "direct") {
      const r = await send(registry.connect(issuer)[fn](...args), conf);
      record(net, mode, type, "tx", N, run, index, r, proofLen);
      return;
    }
    const data = encodeCall(registry.interface, fn, args);
    const p = await propose(ms, owners[0], regAddr, data, conf);
    const a = await approve(ms, owners[1], p.id, conf);
    if (!a.executed) throw new Error(`${fn}: the multisig did not run the call`);
    record(net, mode, type, "propose", N, run, index, p.receipt, proofLen);
    record(net, mode, type, "approve", N, run, index, a.receipt, proofLen);
  };
  if (mode === "multisig") await actor("issue", [randomHashes(1)[0]], { type: "warmup", N, run });
  return { registry, actor, issuerAddress };
}

// one batch of N new hashes: issue it, then check one proof with verifyBatch. Returns what revokeFromBatch needs.
async function doBatch(c, N, run, type) {
  const hashes = randomHashes(N);
  const tree = StandardMerkleTree.of(hashes.map((h) => [h]), ["bytes32"]);
  const target = hashes[Math.floor(N / 2)];
  const proof = tree.getProof([target]);
  if (!StandardMerkleTree.verify(tree.root, ["bytes32"], [target], proof)) throw new Error("local proof check failed");
  await c.actor("issueBatch", [tree.root, N], { type, N, run, proofLen: proof.length });
  const batchId = await c.registry.batchCount();
  const [status, who] = await c.registry.verifyBatch(batchId, target, proof);
  if (status !== 1n) throw new Error(`verifyBatch(${N}) status ${status}, expected 1 (Valid)`);
  if (who !== c.issuerAddress) throw new Error("the batch issuer is not the expected address");
  return { batchId, target, proof };
}

async function hardhatCampaign() {
  const [admin, issuer, u2, u3] = await hre.ethers.getSigners();
  const net = "hardhat", owners = [issuer, u2, u3];
  for (const N of SIZES) {
    for (let run = 1; run <= RUNS; run++) {
      for (const mode of ["direct", "multisig"]) {
        const base = { net, mode, admin, issuer, owners, conf: 1, N, run };
        // a) one by one
        let c = await freshCase(base);
        const hashes = randomHashes(N);
        for (let i = 0; i < N; i++) await c.actor("issue", [hashes[i]], { type: "issue", N, run, index: i });
        await c.actor("revoke", [hashes[Math.floor(N / 2)], REASON], { type: "revoke", N, run });
        // b) one batch: the first batch of a new contract, then a second one
        c = await freshCase(base);
        const first = await doBatch(c, N, run, "issueBatch_first");
        await c.actor("revokeFromBatch", [first.batchId, first.target, first.proof, REASON], { type: "revokeFromBatch", N, run, proofLen: first.proof.length });
        await doBatch(c, N, run, "issueBatch_second");
      }
    }
    console.log(`hardhat N=${N}: ${RUNS} runs done (direct and multisig)`);
  }
}

async function cliqueCheck() {
  const { ethers } = hre, net = "clique", conf = 1;
  const names = ["ministry-admin", "university-issuer", "university-2", "university-3"];
  const [admin, ...owners] = names.map((n) => getWallet(n, ethers.provider));
  [admin, ...owners].forEach((w, i) => {
    if (w.address.toLowerCase() !== accounts[names[i]].toLowerCase()) throw new Error(`${names[i]} key does not match config/accounts.json`);
  });
  const official = require("../../deployments/clique.json");
  const readOfficial = async () => (await ethers.getContractAt("CertificateRegistry", official.address)).batchCount();
  console.log(`official contract ${official.address}: batchCount before = ${await readOfficial()}`);

  const c = await freshCase({ net, mode: "multisig", admin, issuer: owners[0], owners, conf, N: 1, run: 1 });
  const address = await c.registry.getAddress();
  console.log(`separate test registry ${address}, test University multisig ${c.issuerAddress}`);
  const [h1] = randomHashes(1);
  await c.actor("issue", [h1], { type: "issue", N: 1, run: 1 });
  await doBatch(c, 10, 1, "issueBatch_first");    // batchCount 0 -> 1
  await doBatch(c, 100, 1, "issueBatch_second");  // batchCount 1 -> 2
  const after = await readOfficial();
  console.log(`official contract batchCount after = ${after}`);
  if (after !== 0n) throw new Error("official contract batchCount is not 0");
  fs.writeFileSync(path.join(RES, "clique-test-contracts.json"), JSON.stringify({
    network: net, chainId: 43, registry: address, universityMultisig: c.issuerAddress, deployer: admin.address,
    owners: owners.map((o) => o.address), measuredAt: new Date().toISOString(),
    note: "Separate test contracts for the gas check. Not the official contracts of deployments/clique.json.",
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
