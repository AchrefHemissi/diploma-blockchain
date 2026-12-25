// Deploys CertificateRegistry and grants ISSUER_ROLE to the University.
//   npx hardhat run scripts/deploy.js --network pow|clique   -> writes deployments/<network>.json
//   npx hardhat run scripts/deploy.js                        -> hardhat network, test signers, no file
// On pow/clique the deployer is "ministry-admin" (picked by name from KEYS_DIR) and the issuer is
// "university-issuer" from config/accounts.json.
const fs = require("fs");
const path = require("path");
const hre = require("hardhat");
const { getWallet } = require("../config/load-keys");
const accounts = require("../config/accounts.json");

const LIVE_NETWORKS = ["pow", "clique"];
// Blocks to wait on pow/clique before trusting a transaction: neither network has finality (README D10).
const CONFIRMATIONS = 3;
// Seconds an admin handover must wait between begin and accept (AccessControlDefaultAdminRules).
const ADMIN_DELAY = 2 * 24 * 3600;

async function main() {
  const { ethers, network } = hre;
  const live = LIVE_NETWORKS.includes(network.name);

  let admin, issuerAddress;
  if (live) {
    admin = getWallet("ministry-admin", ethers.provider);
    issuerAddress = accounts["university-issuer"];
    if (admin.address.toLowerCase() !== accounts["ministry-admin"].toLowerCase()) {
      throw new Error(`ministry-admin key (${admin.address}) does not match config/accounts.json`);
    }
  } else {
    const [a, i] = await ethers.getSigners();
    admin = a;
    issuerAddress = i.address;
  }

  const { chainId } = await ethers.provider.getNetwork();
  console.log(`network ${network.name} (chainId ${chainId})`);
  console.log(`deployer (ministry-admin): ${admin.address}`);
  console.log(`admin handover delay: ${ADMIN_DELAY} s`);

  const confirmations = live ? CONFIRMATIONS : 1;
  const registry = await ethers.deployContract("CertificateRegistry", [ADMIN_DELAY], admin);
  console.log(`waiting for ${confirmations} confirmation(s)...`);
  const receipt = await registry.deploymentTransaction().wait(confirmations);
  const address = await registry.getAddress();
  console.log(`CertificateRegistry: ${address} (block ${receipt.blockNumber}, gasUsed ${receipt.gasUsed})`);

  const ISSUER_ROLE = await registry.ISSUER_ROLE();
  const grant = await (await registry.grantRole(ISSUER_ROLE, issuerAddress)).wait(confirmations);
  console.log(`ISSUER_ROLE granted to ${issuerAddress} (block ${grant.blockNumber}, gasUsed ${grant.gasUsed})`);
  if (!(await registry.hasRole(ISSUER_ROLE, issuerAddress))) throw new Error("ISSUER_ROLE was not granted");

  const deployment = {
    network: network.name,
    chainId: Number(chainId),
    address,
    deployBlock: receipt.blockNumber,
    deployer: admin.address,
    deployedAt: new Date().toISOString(),
  };

  if (live) {
    const file = path.join(__dirname, "..", "deployments", `${network.name}.json`);
    fs.writeFileSync(file, JSON.stringify(deployment, null, 2) + "\n");
    console.log(`saved ${path.relative(process.cwd(), file)}`);
  } else {
    console.log(`not saved (${network.name} is not a live network):`);
    console.log(JSON.stringify(deployment, null, 2));
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
