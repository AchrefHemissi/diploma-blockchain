// Second owner: shows what a University multisig proposal does, checks it, then approves it. The second
// approval runs the call. The approver should always check what is signed:
//   - a batch: --pdfs <folder> is required, and the root rebuilt from those PDFs must equal the proposed one;
//   - one diploma: --pdf <file> checks that its hash is the proposed one.
// When the approval issues a batch, the proofs are written to samples/proofs/<net>/batch-<id>/.
const fs = require("fs");
const { approveProposal } = require("./lib/issuance");
const { parseArgs, UsageError, makeContext, ownerSigner, run, printApproval } = require("./lib/cli");

const USAGE = `usage: node scripts/approve.js <proposalId> --network <pow|clique|localhost> [--as <owner>] [--pdfs <folder>] [--pdf <file>]
  --as    the approving owner (default university-2); it must not be the proposer
  --pdfs  the folder of PDFs of a batch proposal (required for a batch)
  --pdf   the PDF of a single issue or revocation proposal (recommended)`;

run(async () => {
  const a = parseArgs(process.argv.slice(2), { flags: ["network", "as", "pdfs", "pdf"] });
  if (a._.length !== 1 || !/^[0-9]+$/.test(a._[0])) throw new UsageError("give one proposal id");
  for (const p of [a.pdfs, a.pdf]) if (p && !fs.existsSync(p)) throw new UsageError(`${p} not found`);
  const id = Number(a._[0]);
  const approverName = a.as || "university-2";

  const ctx = await makeContext(a.network);
  console.log(`network ${ctx.net} (${ctx.url}), University multisig ${ctx.deployment.universityMultisig}`);
  const res = await approveProposal(ctx, await ownerSigner(ctx, approverName), id, { pdfs: a.pdfs, pdf: a.pdf });
  console.log(`Approved by ${approverName}.`);
  printApproval(res);
}, USAGE);
