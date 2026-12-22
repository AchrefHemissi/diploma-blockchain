// Generates network/clique/genesis.json from config/accounts.json (nobody computes extraData by hand).
// Usage: node scripts/make-genesis.js
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const accounts = require(path.join(ROOT, "../../config/accounts.json"));
const need = ["university-signer", "ministry-signer", "ministry-admin", "university-issuer", "outsider"];
for (const k of need) if (!accounts[k]) throw new Error(`${k} missing in config/accounts.json`);

const strip = (a) => a.toLowerCase().replace(/^0x/, "");
// Clique extraData = 32 bytes vanity + signer addresses (sorted ascending) + 65 bytes seal (zeros).
const signers = [accounts["university-signer"], accounts["ministry-signer"]].map(strip).sort();
const extraData = "0x" + "0".repeat(64) + signers.join("") + "0".repeat(130);

const funded = [accounts["ministry-admin"], accounts["university-issuer"], accounts.outsider];
const alloc = {};
for (const a of funded) alloc[strip(a)] = { balance: "0x3635c9adc5dea00000" }; // 1000 ETH

const genesis = {
  config: {
    chainId: 43,
    homesteadBlock: 0, eip150Block: 0, eip155Block: 0, eip158Block: 0, byzantiumBlock: 0,
    constantinopleBlock: 0, petersburgBlock: 0, istanbulBlock: 0, berlinBlock: 0, londonBlock: 0,
    clique: { period: 5, epoch: 30000 },
  },
  nonce: "0x0",
  timestamp: "0x0",
  extraData,
  gasLimit: "0x1c9c380",
  difficulty: "0x1",
  mixHash: "0x" + "0".repeat(64),
  coinbase: "0x" + "0".repeat(40),
  parentHash: "0x" + "0".repeat(64),
  alloc,
};
fs.writeFileSync(path.join(ROOT, "genesis.json"), JSON.stringify(genesis, null, 2) + "\n");
console.log("genesis.json written, signers:", signers.map((s) => "0x" + s).join(", "));
