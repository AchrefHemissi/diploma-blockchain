// Decrypts Geth keystore files for Hardhat networks (pow, clique, testnet).
// Layout (as written by geth --keystore): <KEYS_DIR>/<name>/UTC--*  and  <KEYS_DIR>/<name>/password.txt
// Missing keys are skipped: compile and hardhat/localhost networks work without any key.
const fs = require("fs");
const path = require("path");
const { Wallet } = require("ethers");

function loadKey(name, keysDir) {
  if (!name) return null;
  const dir = path.resolve(keysDir || process.env.KEYS_DIR || "./keys", name);
  const ksDir = dir;
  const pwFile = path.join(dir, "password.txt");
  try {
    if (!fs.existsSync(ksDir) || !fs.existsSync(pwFile)) return null;
    const files = fs.readdirSync(ksDir).filter((f) => f.startsWith("UTC--"));
    if (files.length === 0) return null;
    const json = fs.readFileSync(path.join(ksDir, files[0]), "utf8");
    const password = fs.readFileSync(pwFile, "utf8").trim();
    return Wallet.fromEncryptedJsonSync(json, password).privateKey;
  } catch (e) {
    console.warn(`[load-keys] could not load key "${name}": ${e.message}`);
    return null;
  }
}

/** @param {string[]} names key folder names; returns private keys found (possibly []) */
function loadKeys(names, keysDir) {
  return names.map((n) => loadKey(n, keysDir)).filter(Boolean);
}

module.exports = { loadKey, loadKeys };
