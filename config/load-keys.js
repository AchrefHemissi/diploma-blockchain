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

/**
 * All-or-nothing: returns the private keys in the SAME order as `names`, or [] if any is
 * missing. Never skips one silently, so positions in getSigners() cannot shift.
 */
function loadKeys(names, keysDir) {
  const keys = names.map((n) => loadKey(n, keysDir));
  if (keys.some((k) => !k)) {
    if (keys.some(Boolean)) {
      const missing = names.filter((_, i) => !keys[i]);
      console.warn(`[load-keys] missing keys (${missing.join(", ")}): network accounts left empty`);
    }
    return [];
  }
  return keys;
}

/**
 * Pick an account BY NAME instead of by position. Throws a clear error if the key is missing.
 * @param {string} name e.g. "ministry-admin"
 * @param {import("ethers").Provider} [provider] e.g. hre.ethers.provider
 */
function getWallet(name, provider, keysDir) {
  const pk = loadKey(name, keysDir);
  if (!pk) throw new Error(`Key "${name}" not found or unreadable in KEYS_DIR (${process.env.KEYS_DIR || "./keys"})`);
  return new Wallet(pk, provider);
}

module.exports = { loadKey, loadKeys, getWallet };
