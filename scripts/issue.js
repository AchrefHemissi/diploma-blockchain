// Issue ONE diploma: proposes issue(SHA-256 of the PDF) to the University multisig (GUIDE §7.1).
// A second owner approves it with scripts/approve.js; the second approval runs it.
const fs = require("fs");
const path = require("path");
const { hashFile } = require("../merkle/lib");
const { proposeCall } = require("./lib/issuance");
const { parseArgs, UsageError, makeContext, ownerSigner, run, finishProposal } = require("./lib/cli");

const USAGE = `usage: node scripts/issue.js <pdf> --network <pow|clique|localhost> [--as <owner>] [--approve-with <owner>]
  --as            the owner who proposes (default university-issuer)
  --approve-with  a second owner approves at once, on this machine (demo); otherwise use scripts/approve.js`;

run(async () => {
  const a = parseArgs(process.argv.slice(2), { flags: ["network", "as", "approve-with"] });
  if (a._.length !== 1) throw new UsageError("give exactly one PDF");
  const pdf = a._[0];
  if (!fs.existsSync(pdf)) throw new UsageError(`${pdf} not found`);
  const proposerName = a.as || "university-issuer";

  const ctx = await makeContext(a.network);
  console.log(`network ${ctx.net} (${ctx.url}), registry ${ctx.deployment.address}`);
  console.log(`University multisig ${ctx.deployment.universityMultisig}`);
  const certHash = hashFile(pdf);
  console.log(`${path.basename(pdf)}  SHA-256 ${certHash}`);

  const id = await proposeCall(ctx, await ownerSigner(ctx, proposerName), "issue", [certHash]);
  console.log(`Proposal ${id} created by ${proposerName} (1 approval of 2)`);
  await finishProposal(ctx, a, id, proposerName, { pdf },
    `node scripts/approve.js ${id} --as university-2 --pdf ${pdf} --network ${ctx.net}`);
}, USAGE);
