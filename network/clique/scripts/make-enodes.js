// Derives the enode URLs from nodekeys/*.key and writes static-nodes.json and config.toml.
// Creates a missing node key (random). Existing keys are never overwritten, so enodes stay stable.
// Usage: node scripts/make-enodes.js
const fs = require("fs");
const path = require("path");
const { SigningKey, Wallet } = require("ethers");

const ROOT = path.join(__dirname, "..");
const NODES = [["university", "172.26.0.11"], ["ministry", "172.26.0.12"], ["verifier", "172.26.0.13"]];

const enodes = NODES.map(([name, ip]) => {
  const file = path.join(ROOT, "nodekeys", `${name}.key`);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Wallet.createRandom().privateKey.slice(2) + "\n");
  }
  const key = "0x" + fs.readFileSync(file, "utf8").trim();
  const pub = SigningKey.computePublicKey(key, false).slice(4); // drop 0x04: 64-byte public key
  return `enode://${pub}@${ip}:30303`;
});

fs.writeFileSync(path.join(ROOT, "static-nodes.json"), JSON.stringify(enodes, null, 2) + "\n");
fs.writeFileSync(
  path.join(ROOT, "config.toml"),
  "# Static peers (P2P only). Geth 1.11 ignores static-nodes.json, so this file is what reconnects peers.\n" +
    `[Node.P2P]\nStaticNodes = [${enodes.map((e) => JSON.stringify(e)).join(", ")}]\n`
);
console.log(enodes.join("\n"));
