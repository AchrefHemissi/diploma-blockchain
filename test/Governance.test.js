// Version 3: the Ministry and the University are 2-of-3 multisigs. Same fixture as scripts/deploy.js.
const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture, time } = require("@nomicfoundation/hardhat-toolbox/network-helpers");
const { StandardMerkleTree } = require("@openzeppelin/merkle-tree");
const { encodeCall, propose, approve, readProposal } = require("../scripts/lib/multisig");

const Status = { Unknown: 0n, Valid: 1n, Revoked: 2n };
const h = (s) => ethers.sha256(ethers.toUtf8Bytes(s));
const tree = (hashes) => StandardMerkleTree.of(hashes.map((x) => [x]), ["bytes32"]);
const ADMIN_DELAY = 3 * 24 * 3600;

describe("Governance with multisigs (version 3)", () => {
  async function deploy() {
    const [m1, m2, m3, u1, u2, u3, u4, outsider, newUni] = await ethers.getSigners();
    const ministry = await ethers.deployContract("MultiSig", [[m1.address, m2.address, m3.address]]);
    const university = await ethers.deployContract("MultiSig", [[u1.address, u2.address, u3.address]]);
    const registry = await ethers.deployContract("CertificateRegistry", [ADMIN_DELAY, await ministry.getAddress()], m1);
    const ISSUER_ROLE = await registry.ISSUER_ROLE();
    const regAddr = await registry.getAddress();
    const uniAddr = await university.getAddress();

    // helpers: two owners of a multisig agree on one call to the registry
    const act = async (ms, first, second, fn, args) => {
      const { id } = await propose(ms, first, regAddr, encodeCall(registry.interface, fn, args));
      return { id, ...(await approve(ms, second, id)) };
    };
    const ministryDo = (fn, args) => act(ministry, m1, m2, fn, args);
    const universityDo = (fn, args) => act(university, u1, u2, fn, args);

    await ministryDo("grantRole", [ISSUER_ROLE, uniAddr]);
    return { m1, m2, m3, u1, u2, u3, u4, outsider, newUni, ministry, university, registry, ISSUER_ROLE, regAddr, uniAddr, act, ministryDo, universityDo };
  }

  // ---- The deployment itself
  it("the admin is the Ministry multisig, the issuer is the University multisig, the deployer has no role", async () => {
    const { registry, ministry, university, m1, ISSUER_ROLE } = await loadFixture(deploy);
    expect(await registry.defaultAdmin()).to.equal(await ministry.getAddress());
    expect(await registry.defaultAdminDelay()).to.equal(BigInt(ADMIN_DELAY));
    expect(await registry.hasRole(ISSUER_ROLE, await university.getAddress())).to.equal(true);
    expect(await registry.hasRole(await registry.DEFAULT_ADMIN_ROLE(), m1.address)).to.equal(false);
    expect(await registry.hasRole(ISSUER_ROLE, m1.address)).to.equal(false);
  });

  // ---- One key alone cannot; two keys can
  describe("one key alone cannot, two keys can", () => {
    it("issue", async () => {
      const { registry, university, u1, u2, uniAddr, regAddr } = await loadFixture(deploy);
      const cert = h("d1");
      await expect(registry.connect(u1).issue(cert)).to.be.revertedWithCustomError(registry, "AccessControlUnauthorizedAccount");
      const data = encodeCall(registry.interface, "issue", [cert]);
      const { id } = await propose(university, u1, regAddr, data);
      expect(await registry.certificates(uniAddr, cert)).to.equal(0n);
      await approve(university, u2, id);
      expect((await registry.verify(uniAddr, cert)).status).to.equal(Status.Valid);
    });

    it("revoke", async () => {
      const { registry, university, u1, u3, uniAddr, regAddr, universityDo } = await loadFixture(deploy);
      const cert = h("d1");
      await universityDo("issue", [cert]);
      const { id } = await propose(university, u3, regAddr, encodeCall(registry.interface, "revoke", [cert, "error"]));
      expect((await registry.verify(uniAddr, cert)).status).to.equal(Status.Valid);
      await approve(university, u1, id);
      const v = await registry.verify(uniAddr, cert);
      expect(v.status).to.equal(Status.Revoked);
      expect(v.reason).to.equal("error");
    });

    it("add a university", async () => {
      const { registry, ministry, m1, m2, newUni, regAddr, ISSUER_ROLE } = await loadFixture(deploy);
      await expect(registry.connect(m1).grantRole(ISSUER_ROLE, newUni.address)).to.be.revertedWithCustomError(registry, "AccessControlUnauthorizedAccount");
      const { id } = await propose(ministry, m1, regAddr, encodeCall(registry.interface, "grantRole", [ISSUER_ROLE, newUni.address]));
      expect(await registry.hasRole(ISSUER_ROLE, newUni.address)).to.equal(false);
      await approve(ministry, m2, id);
      expect(await registry.hasRole(ISSUER_ROLE, newUni.address)).to.equal(true);
    });

    it("replace an owner", async () => {
      const { university, u1, u2, u3, u4, uniAddr } = await loadFixture(deploy);
      await expect(university.connect(u1).replaceOwner(u2.address, u4.address)).to.be.revertedWithCustomError(university, "OnlyMultisig");
      const { id } = await propose(university, u1, uniAddr, encodeCall(university.interface, "replaceOwner", [u2.address, u4.address]));
      expect(await university.isOwner(u2.address)).to.equal(true);
      await approve(university, u3, id);
      expect(await university.isOwner(u2.address)).to.equal(false);
      expect(await university.isOwner(u4.address)).to.equal(true);
    });

    it("the University multisig cannot manage roles, and the Ministry multisig cannot issue", async () => {
      const { registry, ministry, university, m1, m2, u1, u2, regAddr, ISSUER_ROLE, newUni } = await loadFixture(deploy);
      let r = await propose(university, u1, regAddr, encodeCall(registry.interface, "grantRole", [ISSUER_ROLE, newUni.address]));
      await expect(approve(university, u2, r.id)).to.be.revertedWithCustomError(registry, "AccessControlUnauthorizedAccount");
      r = await propose(ministry, m1, regAddr, encodeCall(registry.interface, "issue", [h("x")]));
      await expect(approve(ministry, m2, r.id)).to.be.revertedWithCustomError(registry, "AccessControlUnauthorizedAccount");
    });
  });

  // ---- Lost key
  it("lost key: the two others replace it, then revoke an OLD diploma; the University address does not change", async () => {
    const { registry, university, u1, u2, u3, u4, uniAddr, universityDo, act } = await loadFixture(deploy);
    const old = h("diploma issued long ago");
    await universityDo("issue", [old]);
    await time.increase(30 * 24 * 3600);

    // u1 is lost. u2 and u3 replace it (the proposal targets the multisig itself).
    const r = await propose(university, u2, uniAddr, encodeCall(university.interface, "replaceOwner", [u1.address, u4.address]));
    await approve(university, u3, r.id);
    expect(await university.getOwners()).to.deep.equal([u4.address, u2.address, u3.address]);

    // The new owner and an old one revoke the OLD diploma, from the SAME University address.
    await act(university, u4, u2, "revoke", [old, "corrected"]);
    const v = await registry.verify(uniAddr, old);
    expect(v.status).to.equal(Status.Revoked);
    expect(v.reason).to.equal("corrected");
    expect(v.issuer_).to.equal(uniAddr);
    // the lost key is useless now
    await expect(university.connect(u1).propose(await registry.getAddress(), "0x")).to.be.revertedWithCustomError(university, "NotOwner");
  });

  // ---- Stolen key
  it("stolen key: its approval no longer counts after the replacement", async () => {
    const { registry, university, u1, u2, u3, u4, uniAddr, regAddr } = await loadFixture(deploy);
    const fake = h("fake diploma");
    // the thief (u1's key) proposes a fake issuance
    const fakeProposal = await propose(university, u1, regAddr, encodeCall(registry.interface, "issue", [fake]));
    // the honest owners replace u1
    const r = await propose(university, u2, uniAddr, encodeCall(university.interface, "replaceOwner", [u1.address, u4.address]));
    await approve(university, u3, r.id);
    // u2 approves the fake by mistake or on purpose: only ONE counted approval (u2), u1's is ignored
    const { executed } = await approve(university, u2, fakeProposal.id);
    expect(executed).to.equal(false);
    const p = await readProposal(university, fakeProposal.id);
    expect(p.approvals).to.equal(1);
    expect(p.approvedBy).to.deep.equal([u2.address]);
    expect((await registry.verify(uniAddr, fake)).status).to.equal(Status.Unknown);
    // and the thief cannot approve or cancel anything any more
    await expect(university.connect(u1).cancelApproval(fakeProposal.id)).to.be.revertedWithCustomError(university, "NotOwner");
  });

  // ---- Two stolen keys
  describe("two stolen keys", () => {
    async function stolen() {
      const f = await loadFixture(deploy);
      const { registry, uniAddr, universityDo } = f;
      // before the theft: an old single diploma and an old batch
      const oldSingle = h("old single");
      const oldHashes = ["o1", "o2"].map(h);
      const oldTree = tree(oldHashes);
      await universityDo("issue", [oldSingle]);
      await universityDo("issueBatch", [oldTree.root, 2]);
      await time.increase(24 * 3600);
      const since = BigInt(await time.latest()) + 1n; // the theft happens from the next block on
      await time.increase(3600);
      // the thief (u1 + u2) issues a fake single and a fake batch under the real University address
      const fakeSingle = h("fake single");
      const fakeHashes = ["f1", "f2"].map(h);
      const fakeTree = tree(fakeHashes);
      await universityDo("issue", [fakeSingle]);
      await universityDo("issueBatch", [fakeTree.root, 2]);
      expect((await registry.verify(uniAddr, fakeSingle)).status).to.equal(Status.Valid); // looks genuine
      return { ...f, oldSingle, oldHashes, oldTree, fakeSingle, fakeHashes, fakeTree, since };
    }

    it("the fakes become Revoked 'issuer-compromised'; older diplomas stay Valid (single and batch)", async () => {
      const f = await stolen();
      const { registry, uniAddr, ministryDo, since, oldSingle, oldHashes, oldTree, fakeSingle, fakeHashes, fakeTree, ISSUER_ROLE } = f;
      await ministryDo("markIssuerCompromised", [uniAddr, since]);
      expect(await registry.compromisedSince(uniAddr)).to.equal(since);
      expect(await registry.hasRole(ISSUER_ROLE, uniAddr)).to.equal(false);

      const fs = await registry.verify(uniAddr, fakeSingle);
      expect(fs.status).to.equal(Status.Revoked);
      expect(fs.reason).to.equal("issuer-compromised");
      expect((await registry.verify(uniAddr, oldSingle)).status).to.equal(Status.Valid);

      // batches: 1 = old, 2 = fake
      const fb = await registry.verifyBatch(2, fakeHashes[0], fakeTree.getProof([fakeHashes[0]]));
      expect(fb.status).to.equal(Status.Revoked);
      expect(fb.reason).to.equal("issuer-compromised");
      const ob = await registry.verifyBatch(1, oldHashes[1], oldTree.getProof([oldHashes[1]]));
      expect(ob.status).to.equal(Status.Valid);
      expect(ob.reason).to.equal("");
    });

    it("the thief can no longer issue or revoke, and a normal revocation keeps its own reason", async () => {
      const f = await stolen();
      const { registry, university, u1, u2, uniAddr, regAddr, ministryDo, since, oldSingle, fakeSingle } = f;
      // before the marking, the honest side revokes the fake with "fraud"
      await f.universityDo("revoke", [fakeSingle, "fraud"]);
      await ministryDo("markIssuerCompromised", [uniAddr, since]);
      expect((await registry.verify(uniAddr, fakeSingle)).reason).to.equal("fraud"); // not overwritten
      // the thief's next proposals fail
      const r = await propose(university, u1, regAddr, encodeCall(registry.interface, "issue", [h("another fake")]));
      await expect(approve(university, u2, r.id)).to.be.revertedWithCustomError(registry, "AccessControlUnauthorizedAccount");
      expect((await registry.verify(uniAddr, oldSingle)).status).to.equal(Status.Valid);
    });

    it("the admin can correct the date later", async () => {
      const f = await stolen();
      const { registry, uniAddr, ministryDo, since, oldSingle, fakeSingle } = f;
      // first a date that is too late: the fakes are not caught...
      await ministryDo("markIssuerCompromised", [uniAddr, BigInt(await time.latest())]);
      // ...then corrected to an earlier date
      const earlier = since - 3n * 24n * 3600n;
      await ministryDo("markIssuerCompromised", [uniAddr, earlier]);
      expect(await registry.compromisedSince(uniAddr)).to.equal(earlier);
      expect((await registry.verify(uniAddr, fakeSingle)).status).to.equal(Status.Revoked);
      // the old single (issued 1 day + 1 hour before the fake) is now inside the doubtful period too
      expect((await registry.verify(uniAddr, oldSingle)).status).to.equal(Status.Revoked);
    });
  });

  // ---- The marked address is closed for ever; bad arguments
  describe("markIssuerCompromised", () => {
    it("a compromised address can never get ISSUER_ROLE again", async () => {
      const { registry, ministryDo, uniAddr, ISSUER_ROLE } = await loadFixture(deploy);
      await ministryDo("markIssuerCompromised", [uniAddr, await time.latest()]);
      await expect(ministryDo("grantRole", [ISSUER_ROLE, uniAddr])).to.be.revertedWithCustomError(registry, "IssuerIsCompromised");
      expect(await registry.hasRole(ISSUER_ROLE, uniAddr)).to.equal(false);
    });

    it("rejects a zero date and a future date", async () => {
      const { registry, ministryDo, uniAddr } = await loadFixture(deploy);
      await expect(ministryDo("markIssuerCompromised", [uniAddr, 0])).to.be.revertedWithCustomError(registry, "InvalidSince");
      const future = BigInt(await time.latest()) + 3600n;
      await expect(ministryDo("markIssuerCompromised", [uniAddr, future])).to.be.revertedWithCustomError(registry, "InvalidSince");
    });

    it("is admin only, and emits an event", async () => {
      const { registry, ministry, m1, m2, u1, uniAddr, regAddr } = await loadFixture(deploy);
      const since = await time.latest();
      await expect(registry.connect(m1).markIssuerCompromised(uniAddr, since)).to.be.revertedWithCustomError(registry, "AccessControlUnauthorizedAccount");
      await expect(registry.connect(u1).markIssuerCompromised(uniAddr, since)).to.be.revertedWithCustomError(registry, "AccessControlUnauthorizedAccount");
      const { id } = await propose(ministry, m1, regAddr, encodeCall(registry.interface, "markIssuerCompromised", [uniAddr, since]));
      await expect(ministry.connect(m2).approve(id))
        .to.emit(registry, "IssuerCompromised")
        .withArgs(uniAddr, since);
    });
  });

  // ---- Revocation reasons
  describe("revocation reasons", () => {
    it("accepts corrected, fraud, error, withdrawn", async () => {
      const { registry, universityDo, uniAddr } = await loadFixture(deploy);
      for (const reason of ["corrected", "fraud", "error", "withdrawn"]) {
        const cert = h("d-" + reason);
        await universityDo("issue", [cert]);
        await universityDo("revoke", [cert, reason]);
        expect((await registry.verify(uniAddr, cert)).reason).to.equal(reason);
      }
    });

    it("rejects any other reason (revoke and revokeFromBatch), including 'issuer-compromised' and ''", async () => {
      const { registry, universityDo } = await loadFixture(deploy);
      const hashes = ["a", "b"].map(h);
      const t = tree(hashes);
      await universityDo("issue", [h("d1")]);
      await universityDo("issueBatch", [t.root, 2]);
      for (const bad of ["Fraud", "John Smith", "issuer-compromised", ""]) {
        await expect(universityDo("revoke", [h("d1"), bad])).to.be.revertedWithCustomError(registry, "InvalidReason");
        await expect(universityDo("revokeFromBatch", [1, hashes[0], t.getProof([hashes[0]]), bad])).to.be.revertedWithCustomError(registry, "InvalidReason");
      }
    });
  });

  // ---- Admin handover with the multisig: 3 days
  it("admin handover: the Ministry multisig begins it, and it works only after 3 days", async () => {
    const { registry, ministryDo, outsider } = await loadFixture(deploy);
    await ministryDo("beginDefaultAdminTransfer", [outsider.address]);
    await expect(registry.connect(outsider).acceptDefaultAdminTransfer()).to.be.revertedWithCustomError(registry, "AccessControlEnforcedDefaultAdminDelay");
    await time.increase(3 * 24 * 3600 - 60); // just under 3 days
    await expect(registry.connect(outsider).acceptDefaultAdminTransfer()).to.be.revertedWithCustomError(registry, "AccessControlEnforcedDefaultAdminDelay");
    await ministryDo("cancelDefaultAdminTransfer", []); // 2 Ministry owners can still cancel
    await time.increase(3600);
    await expect(registry.connect(outsider).acceptDefaultAdminTransfer()).to.be.revertedWithCustomError(registry, "AccessControlInvalidDefaultAdmin");
  });
});
