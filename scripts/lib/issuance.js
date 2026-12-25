// Issuing and revoking through the University 2-of-3 multisig (GUIDE §5.5, §7.1), shared by
// scripts/issue.js, issue-batch.js, revoke.js, approve.js and test/merkle.test.js.
//
// Every function takes a context `ctx`:
//   { net, chainId, deployment, provider, registry, multisig, confirmations, proofsRoot, log }
// built by scripts/lib/cli.js (real networks) or by the tests (Hardhat network).
//
// Flow: one owner PROPOSES a registry call, a DIFFERENT owner APPROVES it, and the second approval runs
// it. Before proposing and before approving, the call is simulated as the multisig, so a call that
// would fail (AlreadyIssued...) never becomes a proposal.
const fs = require("fs");
const path = require("path");
const lib = require("../../merkle/lib");
const { propose, approve, readProposal } = require("./multisig");

const { registryInterface } = lib;

/** An Error with a plain-words message; `kind` is "contract", "network" or "other". */
function friendly(e, what) {
  const x = lib.explainError(e);
  const err = new Error(`${what}: ${x.message}`);
  err.kind = x.kind;
  err.cause = e;
  return err;
}

/** Write a file once. Same content already there: kept. Different content: refused, never overwritten. */
function writeOnce(file, text) {
  try {
    fs.writeFileSync(file, text, { flag: "wx" });
    return "written";
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
    if (fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n") === text) return "kept";
    throw new Error(`${file} already exists with a different content: it is never overwritten.`);
  }
}

// ------------------------------------------------------------------ Calls through the multisig

/** Simulate a registry call as the University multisig. Throws a plain-words error if it would fail. */
async function preflight(ctx, fn, args) {
  const data = registryInterface.encodeFunctionData(fn, args);
  try {
    await ctx.provider.call({ to: ctx.deployment.address, from: ctx.deployment.universityMultisig, data });
  } catch (e) {
    throw friendly(e, `${fn} would fail, nothing was sent`);
  }
  return data;
}

async function assertOwner(ctx, signer) {
  const who = await signer.getAddress();
  if (!(await ctx.multisig.isOwner(who))) throw new Error(`${who} is not an owner of the University multisig, nothing was sent.`);
  return who;
}

/** Propose a registry call as `owner` (its approval counts as the first one). Returns the proposal id. */
async function proposeCall(ctx, owner, fn, args) {
  const data = await preflight(ctx, fn, args);
  await assertOwner(ctx, owner);
  try {
    const { id } = await propose(ctx.multisig, owner, ctx.deployment.address, data, ctx.confirmations);
    return Number(id);
  } catch (e) {
    throw friendly(e, "The proposal failed");
  }
}

function describeCall(name, a) {
  switch (name) {
    case "issue": return `issue(${a[0]})  - one diploma`;
    case "issueBatch": return `issueBatch(root ${a[0]}, ${a[1]} diplomas)`;
    case "revoke": return `revoke(${a[0]}, "${a[1]}")  - one diploma issued individually`;
    case "revokeFromBatch": return `revokeFromBatch(batch ${a[0]}, ${a[1]}, proof of ${a[2].length} hashes, "${a[3]}")`;
    default: return `${name}(${[...a].join(", ")})`;
  }
}

/** Read a proposal and decode it in plain words. Refuses a proposal that does not target the registry. */
async function describeProposal(ctx, id) {
  let p;
  try {
    p = await readProposal(ctx.multisig, id);
  } catch (e) {
    throw friendly(e, `Cannot read proposal ${id}`);
  }
  if (!lib.sameAddress(p.target, ctx.deployment.address)) {
    throw new Error(`Proposal ${id} calls ${p.target}, not the registry ${ctx.deployment.address}: refused by this script.`);
  }
  const tx = registryInterface.parseTransaction({ data: p.data });
  if (!tx) throw new Error(`Proposal ${id}: cannot decode its call data.`);
  return { ...p, fn: tx.name, args: [...tx.args], text: describeCall(tx.name, tx.args) };
}

/** Registry events of a receipt, decoded. */
function registryEvents(ctx, receipt) {
  return receipt.logs
    .filter((l) => lib.sameAddress(l.address, ctx.deployment.address))
    .map((l) => registryInterface.parseLog(l))
    .filter(Boolean);
}

// ------------------------------------------------------------------ Batches: tree on disk, then proofs

/** Hash a folder of PDFs and build its tree (no file written). */
function buildBatch(folder) {
  const entries = lib.hashFolder(folder);
  return { entries, ...lib.buildTree(entries) };
}

const pendingFile = (ctx, root) => path.join(ctx.proofsRoot, "pending", `${root}.json`);

/**
 * Save the tree of a batch BEFORE anything is sent, so the proofs can always be rebuilt
 * (samples/proofs/<net>/pending/<root>.json). Saving the same tree again keeps the file.
 */
function savePending(ctx, batch) {
  const file = pendingFile(ctx, batch.root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const content = {
    network: ctx.net,
    chainId: ctx.chainId,
    contractAddress: ctx.deployment.address,
    issuer: ctx.deployment.universityMultisig,
    merkleRoot: batch.root,
    size: batch.size,
    files: batch.entries.map(({ file: f, certHash }) => ({ file: f, certHash })),
    tree: lib.dumpTree(batch.tree),
  };
  writeOnce(file, JSON.stringify(content, null, 2) + "\n");
  return file;
}

/**
 * Write one proof per diploma of batch `batchId` into samples/proofs/<net>/batch-<id>/, from the saved
 * tree. Existing proofs are never overwritten (an identical one is kept). The tree moves to tree.json.
 */
function writeBatchProofs(ctx, batchId, root) {
  const file = pendingFile(ctx, root);
  if (!fs.existsSync(file)) {
    throw new Error(`The tree of root ${root} is not saved on this machine (${file}). Rebuild it with: --pdfs <folder of the same PDFs>.`);
  }
  const saved = JSON.parse(fs.readFileSync(file, "utf8"));
  const tree = lib.loadTree(saved.tree);
  if (tree.root !== root) throw new Error(`${file} holds root ${tree.root}, not ${root}.`);

  const dir = path.join(ctx.proofsRoot, `batch-${batchId}`);
  fs.mkdirSync(dir, { recursive: true });
  const meta = { batchId, contractAddress: ctx.deployment.address, chainId: ctx.chainId, issuer: ctx.deployment.universityMultisig };
  const written = [];
  const kept = [];
  for (const { file: pdf, proof } of lib.makeProofs(tree, saved.files, meta)) {
    const out = path.join(dir, pdf.replace(/\.pdf$/i, ".json"));
    (writeOnce(out, lib.proofToText(proof)) === "written" ? written : kept).push(out);
  }
  writeOnce(path.join(dir, "tree.json"), JSON.stringify({ ...saved, batchId }, null, 2) + "\n");
  fs.rmSync(file);
  return { dir, written, kept };
}

/** Rebuild the proofs of an executed batch (after a crash or on another machine). */
async function proofsForBatch(ctx, batchId, pdfs) {
  const b = await ctx.registry.batches(batchId);
  if (b.merkleRoot === "0x" + "0".repeat(64)) throw new Error(`Batch ${batchId} does not exist on ${ctx.net}.`);
  if (!lib.sameAddress(b.issuer, ctx.deployment.universityMultisig)) throw new Error(`Batch ${batchId} was issued by ${b.issuer}, not by the University multisig.`);
  if (pdfs) {
    const batch = buildBatch(pdfs);
    if (batch.root !== b.merkleRoot) throw new Error(`The PDFs in ${pdfs} give root ${batch.root}, batch ${batchId} has root ${b.merkleRoot}.`);
    savePending(ctx, batch);
  }
  return writeBatchProofs(ctx, Number(batchId), b.merkleRoot);
}

// ------------------------------------------------------------------ Approving

/**
 * Approve proposal `id` as `approver`, after showing what it does and checking it:
 *   - issueBatch: `pdfs` is required; the root rebuilt from those PDFs must equal the proposed root.
 *   - issue / revoke / revokeFromBatch: if `pdf` is given, its hash must equal the proposed hash.
 *   - the call is simulated first: if it would fail now, nothing is sent.
 * If this approval runs the call and it is a batch, the proofs are written.
 */
async function approveProposal(ctx, approver, id, { pdfs, pdf } = {}) {
  const d = await describeProposal(ctx, id);
  ctx.log(`Proposal ${id}: ${d.text}`);
  const nameOf = ctx.nameOf || ((a) => a);
  ctx.log(`  approvals so far: ${d.approvals} (${d.approvedBy.map(nameOf).join(", ") || "none"})`);
  if (d.executed) throw new Error(`Proposal ${id} has already run.`);

  if (d.fn === "issueBatch") {
    if (!pdfs) throw new Error("This proposal issues a batch: give --pdfs <folder> so that its root can be checked before you approve.");
    const batch = buildBatch(pdfs);
    if (batch.root !== d.args[0] || batch.size !== Number(d.args[1])) {
      throw new Error(`REFUSED: the PDFs in ${pdfs} give root ${batch.root} (${batch.size} files), but the proposal says root ${d.args[0]} (${d.args[1]} diplomas). Do not approve it.`);
    }
    ctx.log(`  checked: the ${batch.size} PDFs in ${pdfs} give exactly the proposed root`);
    savePending(ctx, batch); // so this machine can write the proofs
  } else if (pdf) {
    const h = lib.hashFile(pdf);
    const proposed = d.fn === "revokeFromBatch" ? d.args[1] : d.args[0];
    if (h !== proposed) throw new Error(`REFUSED: ${pdf} has hash ${h}, the proposal is about ${proposed}. Do not approve it.`);
    ctx.log(`  checked: ${path.basename(pdf)} has the proposed hash`);
  }

  await preflight(ctx, d.fn, d.args);
  const who = await assertOwner(ctx, approver);
  if (await ctx.multisig.approvedBy(id, who)) throw new Error(`${who} already approved proposal ${id}: a different owner must approve it.`);

  let res;
  try {
    res = await approve(ctx.multisig, approver, id, ctx.confirmations);
  } catch (e) {
    throw friendly(e, "The approval failed");
  }
  const events = registryEvents(ctx, res.receipt);
  const batchEvent = events.find((e) => e.name === "BatchIssued");
  const proofs = batchEvent ? writeBatchProofs(ctx, Number(batchEvent.args.batchId), batchEvent.args.merkleRoot) : null;
  return { executed: res.executed, events, proofs, receipt: res.receipt, description: d };
}

// ------------------------------------------------------------------ Revocation

/**
 * The registry call that revokes `pdf`: revoke(hash, reason) for a single diploma, or
 * revokeFromBatch(batchId, hash, proof, reason) when its JSON proof is given (checked against our config).
 */
function revocationCall(ctx, { pdf, reason, proof }) {
  lib.checkReason(reason);
  const certHash = lib.hashFile(pdf);
  if (!proof) return { certHash, fn: "revoke", args: [certHash, reason] };
  const problems = lib.checkProof(proof, {
    certHash,
    chainId: ctx.chainId,
    contractAddress: ctx.deployment.address,
    knownIssuers: [ctx.deployment.universityMultisig],
  });
  if (problems.length) throw new Error(`The proof file cannot be used: ${problems.join("; ")}`);
  return { certHash, fn: "revokeFromBatch", args: [proof.batchId, certHash, proof.proof, reason] };
}

module.exports = {
  friendly,
  writeOnce,
  preflight,
  proposeCall,
  describeProposal,
  registryEvents,
  buildBatch,
  savePending,
  writeBatchProofs,
  proofsForBatch,
  approveProposal,
  revocationCall,
};
