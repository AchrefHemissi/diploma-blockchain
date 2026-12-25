// Issue a whole class as ONE Merkle root, through the University multisig (GUIDE §6, §7.1).
//   1. Hash every PDF of the folder and build the tree (duplicates and an empty folder are refused).
//   2. Save the tree to samples/proofs/<net>/pending/<root>.json BEFORE anything is sent.
//   3. Propose issueBatch(root, size). A second owner approves it (scripts/approve.js --pdfs <folder>).
//   4. The run that executes it reads batchId from the BatchIssued event and writes one proof per PDF
//      into samples/proofs/<net>/batch-<id>/. Existing proofs are never overwritten.
// After a problem, --proofs-for <batchId> rebuilds the proofs of an executed batch.
const fs = require("fs");
const path = require("path");
const { buildBatch, savePending, proposeCall, proofsForBatch } = require("./lib/issuance");
const { parseArgs, UsageError, makeContext, ownerSigner, run, finishProposal } = require("./lib/cli");

const USAGE = `usage: node scripts/issue-batch.js <folder of PDFs> --network <pow|clique|localhost> [--as <owner>] [--approve-with <owner>]
       node scripts/issue-batch.js --proofs-for <batchId> --network <net> [--pdfs <folder>]
  --as            the owner who proposes (default university-issuer)
  --approve-with  a second owner approves at once, on this machine (demo); otherwise use scripts/approve.js
  --proofs-for    rebuild the proofs of an executed batch, from the saved tree or from --pdfs`;

run(async () => {
  const a = parseArgs(process.argv.slice(2), { flags: ["network", "as", "approve-with", "proofs-for", "pdfs"] });

  if (a["proofs-for"]) {
    if (a._.length) throw new UsageError("--proofs-for takes no folder argument (use --pdfs)");
    const ctx = await makeContext(a.network);
    const r = await proofsForBatch(ctx, Number(a["proofs-for"]), a.pdfs);
    console.log(`Proofs of batch ${a["proofs-for"]} in ${path.relative(process.cwd(), r.dir)}: ${r.written.length} written, ${r.kept.length} already there`);
    return;
  }

  if (a._.length !== 1) throw new UsageError("give exactly one folder of PDFs");
  const folder = a._[0];
  if (!fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) throw new UsageError(`${folder} is not a folder`);
  const proposerName = a.as || "university-issuer";

  const ctx = await makeContext(a.network);
  console.log(`network ${ctx.net} (${ctx.url}), registry ${ctx.deployment.address}`);
  console.log(`University multisig ${ctx.deployment.universityMultisig}\n`);

  const batch = buildBatch(folder);
  for (const e of batch.entries) console.log(`${e.certHash}  ${e.file}`);
  console.log(`\n${batch.size} diplomas, Merkle root ${batch.root}`);
  const saved = savePending(ctx, batch);
  console.log(`Tree saved BEFORE sending: ${path.relative(process.cwd(), saved)}`);

  const id = await proposeCall(ctx, await ownerSigner(ctx, proposerName), "issueBatch", [batch.root, batch.size]);
  console.log(`Proposal ${id} created by ${proposerName} (1 approval of 2)`);
  await finishProposal(ctx, a, id, proposerName, { pdfs: folder },
    `node scripts/approve.js ${id} --as university-2 --pdfs ${folder} --network ${ctx.net}`);
}, USAGE);
