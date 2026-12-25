// Read-only check of a version 3 deployment (README 5.4). Sends no transaction, needs no key.
//   node scripts/check-deployment.js pow|clique
// Registry reads go through the RPC filter of the Verifier (only eth_call to the registry is allowed there).
// The multisig owners are read through the University RPC, because the filter does not let eth_call reach them.
const { JsonRpcProvider, Contract } = require("ethers");
const networks = require("../config/networks.json");
const accounts = require("../config/accounts.json");
const registryAbi = require("../artifacts/contracts/CertificateRegistry.sol/CertificateRegistry.json").abi;
const multisigAbi = require("../artifacts/contracts/MultiSig.sol/MultiSig.json").abi;

const net = process.argv[2];
if (!networks[net]) { console.error("usage: node scripts/check-deployment.js pow|clique"); process.exit(2); }
const d = require(`../deployments/${net}.json`);
const nameOf = (a) => Object.entries(accounts).find(([, v]) => v.toLowerCase() === a.toLowerCase())?.[0] ?? "?";
let fail = false;
const check = (ok, text) => { console.log(`  ${ok ? "PASS" : "FAIL"}  ${text}`); if (!ok) fail = true; };

(async () => {
  const filter = new JsonRpcProvider(networks[net].verifierFilter, undefined, { staticNetwork: true });
  const univ = new JsonRpcProvider(networks[net].university, undefined, { staticNetwork: true });
  const registry = new Contract(d.address, registryAbi, filter);
  const ISSUER = await registry.ISSUER_ROLE(), ADMIN = await registry.DEFAULT_ADMIN_ROLE();

  console.log(`Registry ${d.address} read through the filter ${networks[net].verifierFilter}`);
  const admin = await registry.defaultAdmin();
  console.log(`  defaultAdmin()          = ${admin}`);
  console.log(`  defaultAdminDelay()     = ${await registry.defaultAdminDelay()} s`);
  console.log(`  batchCount()            = ${await registry.batchCount()}`);
  check(admin === d.ministryMultisig, "the admin is the Ministry multisig");
  check(await registry.hasRole(ADMIN, d.ministryMultisig), "Ministry multisig has DEFAULT_ADMIN_ROLE");
  check(await registry.hasRole(ISSUER, d.universityMultisig), "University multisig has ISSUER_ROLE");
  for (const n of ["ministry-admin", "university-issuer"]) {
    const a = accounts[n];
    check(!(await registry.hasRole(ADMIN, a)) && !(await registry.hasRole(ISSUER, a)), `${n} (${a}) has no role`);
  }
  check(!(await registry.hasRole(ISSUER, d.ministryMultisig)), "Ministry multisig has no ISSUER_ROLE");

  console.log(`Multisig owners, read through the University RPC ${networks[net].university}`);
  for (const [label, addr, names] of [
    ["Ministry", d.ministryMultisig, ["ministry-admin", "ministry-2", "ministry-3"]],
    ["University", d.universityMultisig, ["university-issuer", "university-2", "university-3"]],
  ]) {
    const ms = new Contract(addr, multisigAbi, univ);
    const owners = await ms.getOwners();
    console.log(`  ${label} multisig ${addr}`);
    owners.forEach((o, i) => console.log(`    owner ${i + 1}: ${o} (${nameOf(o)})`));
    console.log(`    threshold ${await ms.THRESHOLD()} of ${await ms.OWNER_COUNT()}, proposals so far: ${await ms.proposalCount()}`);
    check(JSON.stringify(owners.map(nameOf)) === JSON.stringify(names), `${label} owners are ${names.join(", ")}`);
    check(owners.every((o, i) => o === accounts[names[i]]), `${label} owners match config/accounts.json`);
  }
  filter.destroy(); univ.destroy();
  console.log(fail ? "DEPLOYMENT CHECK FAILED" : "DEPLOYMENT CHECK PASSED");
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e.message); process.exit(1); });
