require("dotenv").config();
require("@nomicfoundation/hardhat-toolbox");
const { loadKeys } = require("./config/load-keys");

const env = process.env;
const powClique = loadKeys([
  env.ISSUER_KEY_NAME || "university-issuer",
  env.ADMIN_KEY_NAME || "ministry-admin",
  env.OUTSIDER_KEY_NAME || "outsider",
]);
const testnetAccounts = loadKeys([env.TESTNET_ADMIN_KEY_NAME, env.TESTNET_ISSUER_KEY_NAME]);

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
    testnet: { url: env.TESTNET_RPC_URL || "http://127.0.0.1:8545", accounts: testnetAccounts },
  },
  gasReporter: { enabled: env.REPORT_GAS === "true" },
};
