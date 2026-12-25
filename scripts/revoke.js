// Revoke ONE diploma through the University multisig (GUIDE §5.2): a diploma issued individually
// (revoke), or a diploma of a batch when its JSON proof is given (revokeFromBatch: only that diploma,
// never the whole batch). The reason must be one of: corrected, fraud, error, withdrawn.
const fs = require("fs");
const path = require("path");
const { REASONS } = require("../merkle/lib");
const { proposeCall, revocationCall } = require("./lib/issuance");
const { parseArgs, UsageError, makeContext, ownerSigner, run, finishProposal } = require("./lib/cli");

const USAGE = `usage: node scripts/revoke.js <pdf> --reason <${REASONS.join("|")}> --network <pow|clique|localhost>
                         [--proof <proof.json>] [--as <owner>] [--approve-with <owner>]
  --proof         the JSON proof of a batch diploma (without it: a diploma issued individually)
  --as            the owner who proposes (default university-issuer)
  --approve-with  a second owner approves at once, on this machine (demo); otherwise use scripts/approve.js`;

run(async () => {
  const a = parseArgs(process.argv.slice(2), { flags: ["network", "reason", "proof", "as", "approve-with"] });
  if (a._.length !== 1) throw new UsageError("give exactly one PDF");
  if (!a.reason) throw new UsageError(`--reason is required (${REASONS.join(", ")})`);
  const pdf = a._[0];
  if (!fs.existsSync(pdf)) throw new UsageError(`${pdf} not found`);
  if (a.proof && !fs.existsSync(a.proof)) throw new UsageError(`${a.proof} not found`);
  const proposerName = a.as || "university-issuer";

  const ctx = await makeContext(a.network);
  console.log(`network ${ctx.net} (${ctx.url}), registry ${ctx.deployment.address}`);
  const proof = a.proof ? JSON.parse(fs.readFileSync(a.proof, "utf8")) : undefined;
  const call = revocationCall(ctx, { pdf, reason: a.reason, proof });
  console.log(`${path.basename(pdf)}  SHA-256 ${call.certHash}`);
  console.log(proof ? `batch diploma: batch ${proof.batchId}, reason "${a.reason}"` : `diploma issued individually, reason "${a.reason}"`);

  const id = await proposeCall(ctx, await ownerSigner(ctx, proposerName), call.fn, call.args);
  console.log(`Proposal ${id} created by ${proposerName} (1 approval of 2)`);
  await finishProposal(ctx, a, id, proposerName, { pdf },
    `node scripts/approve.js ${id} --as university-2 --pdf ${pdf} --network ${ctx.net}`);
}, USAGE);
