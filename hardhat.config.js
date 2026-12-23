require("dotenv").config();
require("@nomicfoundation/hardhat-toolbox");
const { loadKeys } = require("./config/load-keys");

const env = process.env;
// Order is fixed: [0] admin, [1] issuer, [2] outsider. Prefer getWallet(name) in scripts.
const powClique = loadKeys([
  env.ADMIN_KEY_NAME || "ministry-admin",
  env.ISSUER_KEY_NAME || "university-issuer",
  env.OUTSIDER_KEY_NAME || "outsider",
]);

module.exports = {
  solidity: {
    version: "0.8.24",
    // paris: our PoW/Clique networks do not support PUSH0
    settings: { evmVersion: "paris", optimizer: { enabled: true, runs: 200 } },
  },
  networks: {
    hardhat: {},
    localhost: { url: "http://127.0.0.1:8545" },
    pow: { url: "http://127.0.0.1:8042", chainId: 42, accounts: powClique },
    clique: { url: "http://127.0.0.1:9042", chainId: 43, accounts: powClique },
  },
  gasReporter: { enabled: env.REPORT_GAS === "true" },
};
