// Validation scenario 4 (GUIDE §12): an account that is not the issuer cannot issue. Read only: it
// simulates issue(hash) as several accounts with eth_call (no key, no transaction) and prints the answer
// of the registry. Only the University multisig may issue, and only after 2 of its owners approve.
//   node scripts/check-unauthorized.js <pdf> --network <pow|clique|localhost>
const fs = require("fs");
const path = require("path");
const lib = require("../merkle/lib");
const { parseArgs, UsageError, makeContext, run } = require("./lib/cli");
const accounts = require("../config/accounts.json");

const USAGE = "usage: node scripts/check-unauthorized.js <pdf> --network <pow|clique|localhost>";

run(async () => {
  const a = parseArgs(process.argv.slice(2), { flags: ["network"] });
  if (a._.length !== 1 || !fs.existsSync(a._[0])) throw new UsageError("give one existing PDF");
  const ctx = await makeContext(a.network);
  const certHash = lib.hashFile(a._[0]);
  const data = lib.registryInterface.encodeFunctionData("issue", [certHash]);
  console.log(`network ${ctx.net}, registry ${ctx.deployment.address}`);
  console.log(`issue(${certHash})  - ${path.basename(a._[0])}, simulated with eth_call, nothing is sent\n`);

  const who = [
    ["outsider (no role)", accounts.outsider],
    ["university-issuer alone (one owner, not the issuer)", accounts["university-issuer"]],
    ["ministry-admin (an owner of the admin)", accounts["ministry-admin"]],
    ["Ministry multisig (the admin)", ctx.deployment.ministryMultisig],
    ["University multisig (the issuer, after 2 approvals)", ctx.deployment.universityMultisig],
  ].filter(([, addr]) => addr);

  let unexpected = 0;
  for (const [label, from] of who) {
    let answer;
    try {
      await ctx.provider.call({ to: ctx.deployment.address, from, data });
      answer = "ACCEPTED: this account could issue";
    } catch (e) {
      const x = lib.explainError(e);
      if (x.kind === "network") throw e;
      answer = `REFUSED: ${x.name || "revert"} - ${x.message}`;
    }
    const isIssuer = lib.sameAddress(from, ctx.deployment.universityMultisig);
    if (answer.startsWith("ACCEPTED") !== isIssuer && !answer.includes("AlreadyIssued")) unexpected++;
    console.log(`${label}\n  ${from}\n  ${answer}\n`);
  }
  console.log(unexpected ? `${unexpected} UNEXPECTED answer(s)` : "As expected: only the University multisig is accepted.");
  return unexpected ? 1 : 0;
}, USAGE);
