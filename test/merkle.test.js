// Merkle tooling, issuance through the University multisig and verification (GUIDE §6, §7), on the
// Hardhat network, with the 12 diplomas of samples/diplomas/. Uses the same code as the scripts:
// merkle/lib.js and scripts/lib/issuance.js.
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { expect } = require("chai");
const { ethers, artifacts } = require("hardhat");
const { loadFixture } = require("@nomicfoundation/hardhat-toolbox/network-helpers");
const { StandardMerkleTree } = require("@openzeppelin/merkle-tree");
const lib = require("../merkle/lib");
const { REGISTRY_ABI, MULTISIG_ABI } = require("../merkle/abi");
const iss = require("../scripts/lib/issuance");
const { encodeCall, propose, approve } = require("../scripts/lib/multisig");

const DIPLOMAS = path.join(__dirname, "..", "samples", "diplomas");
const ADMIN_DELAY = 3 * 24 * 3600;
const CHAIN_ID = 31337;

const tmpDirs = [];
const tmp = (prefix) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(d);
  return d;
};
const pdf = (n) => path.join(DIPLOMAS, `diploma-${String(n).padStart(2, "0")}.pdf`);

describe("Merkle tooling, issuance and verification (version 3)", () => {
  after(() => tmpDirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

  // Same deployment as scripts/deploy.js, plus the context the scripts use.
  async function deploy() {
    const [m1, m2, m3, u1, u2, u3, outsider] = await ethers.getSigners();
    const ministry = await ethers.deployContract("MultiSig", [[m1.address, m2.address, m3.address]]);
    const university = await ethers.deployContract("MultiSig", [[u1.address, u2.address, u3.address]]);
    const registry = await ethers.deployContract("CertificateRegistry", [ADMIN_DELAY, await ministry.getAddress()], m1);
    const regAddr = await registry.getAddress();
    const uniAddr = await university.getAddress();
    const { id } = await propose(ministry, m1, regAddr, encodeCall(registry.interface, "grantRole", [await registry.ISSUER_ROLE(), uniAddr]));
    await approve(ministry, m2, id);

    const ctx = {
      net: "hardhat",
      chainId: CHAIN_ID,
      deployment: { address: regAddr, universityMultisig: uniAddr, chainId: CHAIN_ID },
      provider: ethers.provider,
      registry: new ethers.Contract(regAddr, REGISTRY_ABI, ethers.provider),
      multisig: new ethers.Contract(uniAddr, MULTISIG_ABI, ethers.provider),
      confirmations: 1,
      proofsRoot: tmp("proofs-"),
      log: () => {},
    };
    const config = { chainId: CHAIN_ID, contractAddress: regAddr, knownIssuers: [uniAddr] };
    return { u1, u2, u3, outsider, registry, university, regAddr, uniAddr, ctx, config };
  }

  // The 12 diplomas issued as batch 1: u1 proposes, u2 approves (which writes the proofs).
  async function deployWithBatch() {
    const f = await deploy();
    const batch = iss.buildBatch(DIPLOMAS);
    iss.savePending(f.ctx, batch);
    const id = await iss.proposeCall(f.ctx, f.u1, "issueBatch", [batch.root, batch.size]);
    const res = await iss.approveProposal(f.ctx, f.u2, id, { pdfs: DIPLOMAS });
    const issuedAt = (await ethers.provider.getBlock(res.receipt.blockNumber)).timestamp;
    const proofOf = (n) => JSON.parse(fs.readFileSync(path.join(res.proofs.dir, `diploma-${String(n).padStart(2, "0")}.json`), "utf8"));
    return { ...f, batch, res, issuedAt, proofOf };
  }

  // A registry that fails the test if it is ever called: proves that a check stopped before any call.
  const noCall = new Proxy({}, { get: () => () => { throw new Error("the contract must not be called"); } });

  // ------------------------------------------------------------------ merkle/lib.js

  describe("merkle/lib.js", () => {
    it("merkle/abi.js matches the compiled contracts (same selectors)", async () => {
      for (const [abi, name] of [[REGISTRY_ABI, "CertificateRegistry"], [MULTISIG_ABI, "MultiSig"]]) {
        const ours = new ethers.Interface(abi);
        const real = new ethers.Interface((await artifacts.readArtifact(name)).abi);
        ours.forEachFunction((f) => expect(real.getFunction(f.selector)?.format(), `${name}.${f.name}`).to.equal(f.format()));
        ours.forEachEvent((e) => expect(real.getEvent(e.topicHash)?.format(), `${name}.${e.name}`).to.equal(e.format()));
        ours.forEachError((e) => expect(real.getError(e.selector)?.format(), `${name}.${e.name}`).to.equal(e.format()));
      }
    });

    it("hashes a file with SHA-256, as bytes32", () => {
      const expected = "0x" + crypto.createHash("sha256").update(fs.readFileSync(pdf(1))).digest("hex");
      expect(lib.hashFile(pdf(1))).to.equal(expected);
      expect(lib.hashFolder(DIPLOMAS).map((e) => e.file)).to.deep.equal(
        Array.from({ length: 12 }, (_, i) => `diploma-${String(i + 1).padStart(2, "0")}.pdf`)
      );
    });

    it("rejects an empty list", () => {
      expect(() => lib.buildTree([])).to.throw("empty");
      expect(() => lib.buildTree(lib.hashFolder(tmp("empty-")))).to.throw("empty");
    });

    it("rejects duplicate hashes and names the files that are the same", () => {
      const d = tmp("dup-");
      fs.copyFileSync(pdf(1), path.join(d, "a.pdf"));
      fs.copyFileSync(pdf(1), path.join(d, "b.pdf"));
      fs.copyFileSync(pdf(2), path.join(d, "c.pdf"));
      expect(() => lib.buildTree(lib.hashFolder(d))).to.throw(/Duplicate diplomas.*a\.pdf = b\.pdf/);
    });

    it("writes proofs in exactly the format of samples/proofs/example.json", () => {
      const example = fs.readFileSync(path.join(__dirname, "..", "samples", "proofs", "example.json"), "utf8").replace(/\r\n/g, "\n");
      const ex = JSON.parse(example);
      // regenerate the example from the same 4 hashes as scripts/make-example-proof.js
      const hs = ["diploma-1", "diploma-2", "diploma-3", "diploma-4"].map((s) => ethers.sha256(ethers.toUtf8Bytes(s)));
      const { tree } = lib.buildTree(hs.map((certHash, i) => ({ file: `d${i}`, certHash })));
      expect(lib.proofToText(lib.makeProof(tree, hs[1], ex))).to.equal(example);
      expect(Object.keys(lib.makeProof(tree, hs[0], ex))).to.deep.equal(Object.keys(ex));
    });
  });

  // ------------------------------------------------------------------ the 12 diplomas as a batch

  describe("batch of the 12 diplomas", () => {
    it("issues them as batch 1 and writes one proof per diploma", async () => {
      const { res, batch, uniAddr, registry } = await loadFixture(deployWithBatch);
      expect(res.executed).to.equal(true);
      const ev = res.events.find((e) => e.name === "BatchIssued");
      expect(ev.args.batchId).to.equal(1n);
      expect(ev.args.merkleRoot).to.equal(batch.root);
      expect(ev.args.size).to.equal(12n);
      expect(ev.args.issuer).to.equal(uniAddr);
      expect((await registry.batches(1)).merkleRoot).to.equal(batch.root);
      expect(res.proofs.written).to.have.length(12);
      expect(fs.existsSync(path.join(res.proofs.dir, "tree.json"))).to.equal(true);
    });

    it("all 12 diplomas are Valid with their proofs", async () => {
      const { ctx, config, proofOf, uniAddr, issuedAt } = await loadFixture(deployWithBatch);
      for (let n = 1; n <= 12; n++) {
        const proof = proofOf(n);
        // the off-chain library agrees with the contract
        expect(StandardMerkleTree.verify(proof.merkleRoot, lib.LEAF_TYPE, [proof.certHash], proof.proof)).to.equal(true);
        const r = await lib.verifyDiploma({ registry: ctx.registry, certHash: lib.hashFile(pdf(n)), proof, config });
        expect(r.result, `diploma ${n}`).to.equal("VALID");
        expect(r.onChain.issuer).to.equal(uniAddr);
        expect(r.onChain.issuedAt).to.equal(issuedAt);
        expect(r.problems).to.deep.equal([]);
      }
    });

    it("a modified PDF is rejected", async () => {
      const { ctx, config, proofOf } = await loadFixture(deployWithBatch);
      const bytes = fs.readFileSync(pdf(3));
      bytes[bytes.length - 20] ^= 1; // one bit changed
      const certHash = lib.hashBytes(bytes);
      const r = await lib.verifyDiploma({ registry: noCall, certHash, proof: proofOf(3), config });
      expect(r.result).to.equal("INVALID");
      expect(r.problems[0]).to.match(/does not match this proof/);
      // and the contract itself does not know that hash in batch 1
      expect((await lib.readStatus(ctx.registry, { certHash, proof: proofOf(3) })).status).to.equal("UNKNOWN");
    });

    it("a modified proof is rejected", async () => {
      const { ctx, config, proofOf } = await loadFixture(deployWithBatch);
      const proof = proofOf(3);
      proof.proof[1] = "0x" + "ab".repeat(32);
      const r = await lib.verifyDiploma({ registry: ctx.registry, certHash: lib.hashFile(pdf(3)), proof, config });
      expect(r.result).to.equal("UNKNOWN");
    });

    it("another student's proof is rejected", async () => {
      const { ctx, config, proofOf } = await loadFixture(deployWithBatch);
      const r = await lib.verifyDiploma({ registry: noCall, certHash: lib.hashFile(pdf(3)), proof: proofOf(4), config });
      expect(r.result).to.equal("INVALID");
      // even if someone edits certHash to make the file "match", the path is the one of diploma 4
      const forged = { ...proofOf(4), certHash: lib.hashFile(pdf(3)) };
      const r2 = await lib.verifyDiploma({ registry: ctx.registry, certHash: lib.hashFile(pdf(3)), proof: forged, config });
      expect(r2.result).to.equal("UNKNOWN");
    });

    it("a wrong chainId is rejected before any call", async () => {
      const { config, proofOf } = await loadFixture(deployWithBatch);
      const r = await lib.verifyDiploma({ registry: noCall, certHash: lib.hashFile(pdf(3)), proof: { ...proofOf(3), chainId: 43 }, config });
      expect(r.result).to.equal("INVALID");
      expect(r.problems.join()).to.match(/wrong network/);
    });

    it("a wrong contract address is rejected before any call", async () => {
      const { config, proofOf } = await loadFixture(deployWithBatch);
      const proof = { ...proofOf(3), contractAddress: "0x5FbDB2315678afecb367f032d93F642f64180aa3" };
      const r = await lib.verifyDiploma({ registry: noCall, certHash: lib.hashFile(pdf(3)), proof, config });
      expect(r.result).to.equal("INVALID");
      expect(r.problems.join()).to.match(/wrong contract/);
    });

    it("an issuer that is not a known issuer is rejected before any call", async () => {
      const { config, proofOf, outsider } = await loadFixture(deployWithBatch);
      const r = await lib.verifyDiploma({ registry: noCall, certHash: lib.hashFile(pdf(3)), proof: { ...proofOf(3), issuer: outsider.address }, config });
      expect(r.result).to.equal("INVALID");
      expect(r.problems.join()).to.match(/unknown issuer/);
    });

    it("never trusts the root written in the proof file", async () => {
      const { ctx, config, proofOf } = await loadFixture(deployWithBatch);
      // a forger builds his own tree with a fake diploma and writes its root into the file
      const fake = ethers.sha256(ethers.toUtf8Bytes("fake diploma"));
      const { tree } = lib.buildTree([{ file: "fake.pdf", certHash: fake }, { file: "x.pdf", certHash: lib.hashFile(pdf(1)) }]);
      const forged = lib.makeProof(tree, fake, proofOf(1)); // same batchId, contract, chainId, issuer
      expect(StandardMerkleTree.verify(forged.merkleRoot, lib.LEAF_TYPE, [fake], forged.proof)).to.equal(true);
      const r = await lib.verifyDiploma({ registry: ctx.registry, certHash: fake, proof: forged, config });
      expect(r.result).to.equal("UNKNOWN");
      expect(r.notes.join()).to.match(/only the on-chain root is used/);
    });

    it("an unknown batch id gives Unknown", async () => {
      const { ctx, config, proofOf } = await loadFixture(deployWithBatch);
      const r = await lib.verifyDiploma({ registry: ctx.registry, certHash: lib.hashFile(pdf(3)), proof: { ...proofOf(3), batchId: 2 }, config });
      expect(r.result).to.equal("UNKNOWN");
    });

    it("a revoked batch diploma reads Revoked with its reason; the other 11 stay Valid", async () => {
      const { ctx, config, proofOf, u1, u3 } = await loadFixture(deployWithBatch);
      const call = iss.revocationCall(ctx, { pdf: pdf(5), reason: "fraud", proof: proofOf(5) });
      expect(call.fn).to.equal("revokeFromBatch");
      const id = await iss.proposeCall(ctx, u1, call.fn, call.args);
      const res = await iss.approveProposal(ctx, u3, id, { pdf: pdf(5) });
      expect(res.events.map((e) => e.name)).to.deep.equal(["CertificateRevoked"]);
      for (let n = 1; n <= 12; n++) {
        const r = await lib.verifyDiploma({ registry: ctx.registry, certHash: lib.hashFile(pdf(n)), proof: proofOf(n), config });
        expect(r.result, `diploma ${n}`).to.equal(n === 5 ? "REVOKED" : "VALID");
        if (n === 5) expect(r.onChain.reason).to.equal("fraud");
      }
    });
  });

  // ------------------------------------------------------------------ one diploma

  describe("one diploma issued individually", () => {
    it("is Valid with verify(issuer, hash), Unknown for another issuer, Revoked after revoke", async () => {
      const { ctx, config, u1, u2, outsider } = await loadFixture(deploy);
      const certHash = lib.hashFile(pdf(12));
      const id = await iss.proposeCall(ctx, u1, "issue", [certHash]);
      await iss.approveProposal(ctx, u2, id, { pdf: pdf(12) });
      expect((await lib.verifyDiploma({ registry: ctx.registry, certHash, config })).result).to.equal("VALID");
      expect((await lib.verifyDiploma({ registry: ctx.registry, certHash, issuer: outsider.address, config })).result).to.equal("UNKNOWN");

      const call = iss.revocationCall(ctx, { pdf: pdf(12), reason: "corrected" });
      expect(call.fn).to.equal("revoke");
      await iss.approveProposal(ctx, u2, await iss.proposeCall(ctx, u1, call.fn, call.args));
      const r = await lib.verifyDiploma({ registry: ctx.registry, certHash, config });
      expect(r.result).to.equal("REVOKED");
      expect(r.onChain.reason).to.equal("corrected");
    });
  });

  // ------------------------------------------------------------------ the multisig flow

  describe("two owners, and checks before anything is sent", () => {
    it("one approval alone issues nothing", async () => {
      const { ctx, u1, registry, uniAddr } = await loadFixture(deploy);
      const certHash = lib.hashFile(pdf(1));
      await iss.proposeCall(ctx, u1, "issue", [certHash]);
      expect(await registry.certificates(uniAddr, certHash)).to.equal(0n);
    });

    it("an account that is not an owner cannot propose", async () => {
      const { ctx, outsider, university } = await loadFixture(deploy);
      await expect(iss.proposeCall(ctx, outsider, "issue", [lib.hashFile(pdf(1))])).to.be.rejectedWith("not an owner");
      expect(await university.proposalCount()).to.equal(0n);
    });

    it("the proposer cannot approve its own proposal", async () => {
      const { ctx, u1 } = await loadFixture(deploy);
      const id = await iss.proposeCall(ctx, u1, "issue", [lib.hashFile(pdf(1))]);
      await expect(iss.approveProposal(ctx, u1, id)).to.be.rejectedWith("a different owner must approve");
    });

    it("refuses to approve a batch whose PDFs give another root", async () => {
      const { ctx, u1, u2, university } = await loadFixture(deploy);
      const batch = iss.buildBatch(DIPLOMAS);
      const id = await iss.proposeCall(ctx, u1, "issueBatch", [batch.root, batch.size]);
      const eleven = tmp("eleven-");
      for (let n = 1; n <= 11; n++) fs.copyFileSync(pdf(n), path.join(eleven, path.basename(pdf(n))));
      await expect(iss.approveProposal(ctx, u2, id, { pdfs: eleven })).to.be.rejectedWith("REFUSED");
      await expect(iss.approveProposal(ctx, u2, id)).to.be.rejectedWith("give --pdfs");
      expect((await university.getProposal(id)).executed).to.equal(false);
    });

    it("refuses to approve a single proposal for another PDF", async () => {
      const { ctx, u1, u2 } = await loadFixture(deploy);
      const id = await iss.proposeCall(ctx, u1, "issue", [lib.hashFile(pdf(10))]);
      await expect(iss.approveProposal(ctx, u2, id, { pdf: pdf(9) })).to.be.rejectedWith("REFUSED");
    });

    it("a call that would fail (AlreadyIssued) is stopped before any proposal", async () => {
      const { ctx, u1, u2, university } = await loadFixture(deploy);
      const certHash = lib.hashFile(pdf(1));
      await iss.approveProposal(ctx, u2, await iss.proposeCall(ctx, u1, "issue", [certHash]));
      const before = await university.proposalCount();
      await expect(iss.proposeCall(ctx, u1, "issue", [certHash])).to.be.rejectedWith("already issued");
      expect(await university.proposalCount()).to.equal(before);
    });

    it("an invalid reason is refused by the script, and by the contract", async () => {
      const { ctx } = await loadFixture(deployWithBatch);
      expect(() => iss.revocationCall(ctx, { pdf: pdf(1), reason: "cheating" })).to.throw("Invalid reason");
      await expect(iss.preflight(ctx, "revoke", [lib.hashFile(pdf(1)), "cheating"])).to.be.rejectedWith("Invalid reason");
    });

    it("the registry error comes back through the multisig and is explained", async () => {
      const { ctx, u1, u2, u3, university } = await loadFixture(deploy);
      const certHash = lib.hashFile(pdf(1));
      const first = await iss.proposeCall(ctx, u1, "issue", [certHash]);
      const second = await iss.proposeCall(ctx, u1, "issue", [certHash]); // both pass the check now
      await iss.approveProposal(ctx, u2, first);
      try {
        await approve(university, u3, second); // bypasses the script's check on purpose
        expect.fail("should revert");
      } catch (e) {
        expect(lib.explainError(e)).to.include({ kind: "contract", name: "AlreadyIssued" });
      }
    });
  });

  // ------------------------------------------------------------------ files on disk

  describe("files on disk", () => {
    it("saves the tree before sending, even if the proposal then fails", async () => {
      const { ctx, outsider } = await loadFixture(deploy);
      const batch = iss.buildBatch(DIPLOMAS);
      const file = iss.savePending(ctx, batch);
      await expect(iss.proposeCall(ctx, outsider, "issueBatch", [batch.root, batch.size])).to.be.rejected;
      const saved = JSON.parse(fs.readFileSync(file, "utf8"));
      expect(lib.loadTree(saved.tree).root).to.equal(batch.root);
      expect(saved.files).to.have.length(12);
    });

    it("never overwrites an existing proof", async () => {
      const { ctx } = await loadFixture(deploy);
      const fresh = { ...ctx, proofsRoot: tmp("proofs-") };
      const batch = iss.buildBatch(DIPLOMAS);
      iss.savePending(fresh, batch);
      const dir = path.join(fresh.proofsRoot, "batch-7");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "diploma-01.json"), "{}\n");
      expect(() => iss.writeBatchProofs(fresh, 7, batch.root)).to.throw("never overwritten");
      expect(fs.readFileSync(path.join(dir, "diploma-01.json"), "utf8")).to.equal("{}\n");
    });

    it("rebuilds the proofs of an executed batch from the PDFs (--proofs-for)", async () => {
      const { ctx, res } = await loadFixture(deployWithBatch);
      const fresh = { ...ctx, proofsRoot: tmp("proofs-") };
      const r = await iss.proofsForBatch(fresh, 1, DIPLOMAS);
      expect(r.written).to.have.length(12);
      for (const f of r.written) {
        expect(fs.readFileSync(f, "utf8")).to.equal(fs.readFileSync(path.join(res.proofs.dir, path.basename(f)), "utf8"));
      }
      // a second run keeps the identical files
      iss.savePending(fresh, iss.buildBatch(DIPLOMAS));
      expect(iss.writeBatchProofs(fresh, 1, (await ctx.registry.batches(1)).merkleRoot).kept).to.have.length(12);
    });
  });

  // ------------------------------------------------------------------ errors

  it("a network error is an error, never Unknown or Invalid", async () => {
    const { config, proofOf, regAddr } = await loadFixture(deployWithBatch);
    const down = new ethers.JsonRpcProvider("http://127.0.0.1:1", CHAIN_ID, { staticNetwork: true });
    const registry = new ethers.Contract(regAddr, REGISTRY_ABI, down);
    let err;
    try {
      await lib.verifyDiploma({ registry, certHash: lib.hashFile(pdf(3)), proof: proofOf(3), config });
    } catch (e) {
      err = e;
    }
    down.destroy();
    expect(err, "verifyDiploma must throw").to.be.an("error");
    expect(lib.explainError(err).kind).to.equal("network");
  });
});
