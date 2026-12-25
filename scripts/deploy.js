// Deploys the Ministry MultiSig, the University MultiSig and the CertificateRegistry (version 3), then
// grants ISSUER_ROLE to the University MultiSig through a Ministry proposal approved by 2 owners.
//   npx hardhat run scripts/deploy.js --network pow|clique   -> writes deployments/<network>.json
//   npx hardhat run scripts/deploy.js --network localhost    -> test signers, writes deployments/localhost.json (gitignored)
//   npx hardhat run scripts/deploy.js                        -> hardhat network, test signers, no file
// Owners (picked by name from KEYS_DIR on pow/clique, nothing is read by position):
//   Ministry:   ministry-admin, ministry-2, ministry-3
//   University: university-issuer, university-2, university-3
// The deployer (ministry-admin) gets NO role in the registry: the admin is the Ministry MultiSig.
const fs = require("fs");
const path = require("path");
const hre = require("hardhat");
const { loadKey, getWallet } = require("../config/load-keys");
const accounts = require("../config/accounts.json");
const { encodeCall, propose, approve, readProposal } = require("./lib/multisig");

const LIVE_NETWORKS = ["pow", "clique"];
// Blocks to wait on pow/clique before trusting a transaction: neither network has finality (README D10).
const CONFIRMATIONS = 3;
// Seconds an admin handover must wait between begin and accept (AccessControlDefaultAdminRules).
// 3 days, so a handover started on Friday evening still leaves Monday to cancel it (README D13).
const ADMIN_DELAY = 3 * 24 * 3600;
// Ether given to each new account (ministry-2, ministry-3, university-2, university-3) for gas.
const FUNDING = "0.1";

const MINISTRY = ["ministry-admin", "ministry-2", "ministry-3"];
const UNIVERSITY = ["university-issuer", "university-2", "university-3"];
const NEW_ACCOUNTS = ["ministry-2", "ministry-3", "university-2", "university-3"];

async function main() {
  const { ethers, network } = hre;
  const live = LIVE_NETWORKS.includes(network.name);
  const confirmations = live ? CONFIRMATIONS : 1;
  const file = path.join(__dirname, "..", "deployments", `${network.name}.json`);

  // ---- Checks first, before any transaction
  let signers; // name -> signer
  if (live) {
    if (fs.existsSync(file)) {
      throw new Error(`${path.relative(process.cwd(), file)} already exists: it is never overwritten. Move it away on purpose first.`);
    }
    const missing = [...MINISTRY, ...UNIVERSITY].filter((n) => !loadKey(n));
    if (missing.length) {
      throw new Error(`Missing keys in KEYS_DIR (${process.env.KEYS_DIR || "./keys"}): ${missing.join(", ")}. Create only the missing ones with: bash scripts/create-accounts.sh --missing (it never touches an existing key), then run again.`);
    }
    signers = Object.fromEntries([...MINISTRY, ...UNIVERSITY].map((n) => [n, getWallet(n, ethers.provider)]));
    for (const n of [...MINISTRY, ...UNIVERSITY]) {
      if (!accounts[n]) throw new Error(`${n} is missing in config/accounts.json (run scripts/create-accounts.sh --missing)`);
      if (signers[n].address.toLowerCase() !== accounts[n].toLowerCase()) {
        throw new Error(`${n} key (${signers[n].address}) does not match config/accounts.json`);
      }
    }
  } else {
    const s = await ethers.getSigners();
    signers = Object.fromEntries([...MINISTRY, ...UNIVERSITY].map((n, i) => [n, s[i]]));
  }
  const deployer = signers["ministry-admin"];

  const { chainId } = await ethers.provider.getNetwork();
  console.log(`network ${network.name} (chainId ${chainId})`);
  console.log(`deployer (ministry-admin, no role in the registry): ${deployer.address}`);
  console.log(`admin handover delay: ${ADMIN_DELAY} s (3 days)`);

  const wait = async (tx, label) => {
    const r = await tx.wait(confirmations);
    console.log(`${label} (block ${r.blockNumber}, gasUsed ${r.gasUsed})`);
    return r;
  };

  // ---- Gas money for the 4 new accounts
  const fund = ethers.parseEther(FUNDING);
  for (const n of NEW_ACCOUNTS) {
    const addr = signers[n].address;
    if ((await ethers.provider.getBalance(addr)) >= fund) continue;
    await wait(await deployer.sendTransaction({ to: addr, value: fund }), `${FUNDING} ETH to ${n} ${addr}`);
  }

  // ---- Deploy
  const addrs = (names) => names.map((n) => signers[n].address);
  const deploy = async (name, args, label) => {
    const c = await ethers.deployContract(name, args, deployer);
    const r = await wait(c.deploymentTransaction(), label);
    console.log(`  ${await c.getAddress()}`);
    return { c, r };
  };
  const { c: ministry } = await deploy("MultiSig", [addrs(MINISTRY)], "Ministry MultiSig");
  const { c: university } = await deploy("MultiSig", [addrs(UNIVERSITY)], "University MultiSig");
  const { c: registry, r: regReceipt } = await deploy(
    "CertificateRegistry",
    [ADMIN_DELAY, await ministry.getAddress()],
    "CertificateRegistry"
  );

  // ---- ISSUER_ROLE to the University MultiSig: Ministry proposal, 2 approvals
  const ISSUER_ROLE = await registry.ISSUER_ROLE();
  const universityAddress = await university.getAddress();
  const data = encodeCall(registry.interface, "grantRole", [ISSUER_ROLE, universityAddress]);
  const { id } = await propose(ministry, signers["ministry-admin"], await registry.getAddress(), data, confirmations);
  console.log(`Ministry proposal ${id}: grantRole(ISSUER_ROLE, University MultiSig), approved by ministry-admin`);
  const { executed } = await approve(ministry, signers["ministry-2"], id, confirmations);
  console.log(`approved by ministry-2, executed: ${executed}`);

  // ---- Checks after
  if (!executed || !(await registry.hasRole(ISSUER_ROLE, universityAddress))) throw new Error("ISSUER_ROLE was not granted");
  if (await registry.hasRole(await registry.DEFAULT_ADMIN_ROLE(), deployer.address)) throw new Error("deployer must not be admin");
  const p = await readProposal(ministry, id);
  console.log(`proposal ${p.id}: executed ${p.executed}, ${p.approvals} approvals`);

  const deployment = {
    network: network.name,
    chainId: Number(chainId),
    address: await registry.getAddress(), // the registry: the RPC filter reads this field
    ministryMultisig: await ministry.getAddress(),
    universityMultisig: universityAddress,
    deployBlock: regReceipt.blockNumber,
    deployer: deployer.address,
    adminDelay: ADMIN_DELAY,
    deployedAt: new Date().toISOString(),
  };

  if (live) {
    fs.writeFileSync(file, JSON.stringify(deployment, null, 2) + "\n", { flag: "wx" }); // wx: fail if it exists
    console.log(`saved ${path.relative(process.cwd(), file)}`);
  } else if (network.name === "localhost") {
    // For the issuance scripts. A new `npx hardhat node` starts from an empty chain, so the old file is
    // always stale and is replaced on purpose. The file is gitignored.
    fs.writeFileSync(file, JSON.stringify(deployment, null, 2) + "\n");
    console.log(`saved ${path.relative(process.cwd(), file)} (local node only, not committed)`);
  } else {
    console.log(`not saved (${network.name} is not a live network):`);
    console.log(JSON.stringify(deployment, null, 2));
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
