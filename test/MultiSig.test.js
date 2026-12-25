const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture } = require("@nomicfoundation/hardhat-toolbox/network-helpers");
const { encodeCall, propose, approve, readProposal } = require("../scripts/lib/multisig");

// The multisig alone, with the registry as a target (any contract would do).
describe("MultiSig", () => {
  async function setup() {
    const [a, b, c, d, outsider] = await ethers.getSigners();
    const ms = await ethers.deployContract("MultiSig", [[a.address, b.address, c.address]]);
    // The multisig is the admin of this registry, so it can do admin things.
    const registry = await ethers.deployContract("CertificateRegistry", [3 * 24 * 3600, await ms.getAddress()]);
    const role = await registry.ISSUER_ROLE();
    const grant = (who) => encodeCall(registry.interface, "grantRole", [role, who.address]);
    return { ms, registry, a, b, c, d, outsider, role, grant, target: await registry.getAddress() };
  }

  it("rejects bad owners at construction (zero address, duplicate)", async () => {
    const [a, b] = await ethers.getSigners();
    const MS = await ethers.getContractFactory("MultiSig");
    await expect(MS.deploy([a.address, b.address, ethers.ZeroAddress])).to.be.revertedWithCustomError(MS, "InvalidOwner");
    await expect(MS.deploy([a.address, b.address, a.address])).to.be.revertedWithCustomError(MS, "InvalidOwner");
  });

  it("one owner alone cannot run anything: propose counts as 1 approval, not enough", async () => {
    const { ms, registry, a, d, role, grant, target } = await loadFixture(setup);
    const { id } = await propose(ms, a, target, grant(d));
    const p = await readProposal(ms, id);
    expect(p.approvals).to.equal(1);
    expect(p.executed).to.equal(false);
    expect(await registry.hasRole(role, d.address)).to.equal(false);
  });

  it("two different owners run the call at once, and emit the events", async () => {
    const { ms, registry, a, b, d, role, grant, target } = await loadFixture(setup);
    await expect(ms.connect(a).propose(target, grant(d)))
      .to.emit(ms, "Proposed")
      .and.to.emit(ms, "Approved")
      .withArgs(1n, a.address);
    await expect(ms.connect(b).approve(1))
      .to.emit(ms, "Approved")
      .withArgs(1n, b.address)
      .and.to.emit(ms, "Executed")
      .withArgs(1n, target);
    expect(await registry.hasRole(role, d.address)).to.equal(true);
    expect((await readProposal(ms, 1)).executed).to.equal(true);
  });

  it("rejects the same owner approving twice (the proposer included)", async () => {
    const { ms, a, b, d, grant, target } = await loadFixture(setup);
    const { id } = await propose(ms, a, target, grant(d));
    await expect(ms.connect(a).approve(id)).to.be.revertedWithCustomError(ms, "AlreadyApproved");
    await ms.connect(b).approve(id); // a 2nd, different owner is fine (and runs it)
    await expect(ms.connect(b).approve(id)).to.be.revertedWithCustomError(ms, "AlreadyExecuted");
  });

  it("rejects an outsider (propose, approve, cancelApproval) and a replaced owner", async () => {
    const { ms, a, d, outsider, grant, target } = await loadFixture(setup);
    await expect(ms.connect(outsider).propose(target, grant(d))).to.be.revertedWithCustomError(ms, "NotOwner");
    await propose(ms, a, target, grant(d));
    await expect(ms.connect(outsider).approve(1)).to.be.revertedWithCustomError(ms, "NotOwner");
    await expect(ms.connect(outsider).cancelApproval(1)).to.be.revertedWithCustomError(ms, "NotOwner");
  });

  it("rejects an unknown proposal and a target that is not a contract", async () => {
    const { ms, a, d } = await loadFixture(setup);
    await expect(ms.connect(a).approve(0)).to.be.revertedWithCustomError(ms, "UnknownProposal");
    await expect(ms.connect(a).approve(7)).to.be.revertedWithCustomError(ms, "UnknownProposal");
    await expect(ms.connect(a).propose(d.address, "0x")).to.be.revertedWithCustomError(ms, "InvalidTarget");
  });

  it("runs a proposal only once: a 3rd approval after execution is rejected", async () => {
    const { ms, a, b, c, d, grant, target } = await loadFixture(setup);
    const { id } = await propose(ms, a, target, grant(d));
    await approve(ms, b, id);
    await expect(ms.connect(c).approve(id)).to.be.revertedWithCustomError(ms, "AlreadyExecuted");
    await expect(ms.connect(a).cancelApproval(id)).to.be.revertedWithCustomError(ms, "AlreadyExecuted");
  });

  it("a failed call reverts with the ORIGINAL error and does not mark the proposal as executed", async () => {
    const { ms, registry, a, b, role, target } = await loadFixture(setup);
    // A call that must fail: the multisig is the admin, so it cannot also become an issuer.
    const bad = encodeCall(registry.interface, "grantRole", [role, await ms.getAddress()]);
    const { id } = await propose(ms, a, target, bad);
    await expect(ms.connect(b).approve(id)).to.be.revertedWithCustomError(registry, "AdminCannotBeIssuer");
    const p = await readProposal(ms, id);
    expect(p.executed).to.equal(false);
    expect(p.approvals).to.equal(1); // b's approval was undone with the revert
    expect(await ms.approvedBy(id, b.address)).to.equal(false);
  });

  it("an owner can take back its approval before execution", async () => {
    const { ms, registry, a, b, d, role, grant, target } = await loadFixture(setup);
    const { id } = await propose(ms, a, target, grant(d));
    await expect(ms.connect(a).cancelApproval(id)).to.emit(ms, "ApprovalCancelled").withArgs(id, a.address);
    expect((await readProposal(ms, id)).approvals).to.equal(0);
    await expect(ms.connect(a).cancelApproval(id)).to.be.revertedWithCustomError(ms, "NotApproved");
    await ms.connect(b).approve(id); // 1 approval only: nothing runs
    expect(await registry.hasRole(role, d.address)).to.equal(false);
  });

  describe("replaceOwner", () => {
    const replace = (ms, oldO, newO) => encodeCall(ms.interface, "replaceOwner", [oldO.address, newO.address]);

    it("cannot be called directly, not even by an owner", async () => {
      const { ms, a, b, d } = await loadFixture(setup);
      await expect(ms.connect(a).replaceOwner(b.address, d.address)).to.be.revertedWithCustomError(ms, "OnlyMultisig");
    });

    it("needs 2 owners; the new owner works, the old one is out", async () => {
      const { ms, a, b, c, d } = await loadFixture(setup);
      const self = await ms.getAddress();
      const { id } = await propose(ms, b, self, replace(ms, a, d));
      expect(await ms.isOwner(a.address)).to.equal(true); // one approval: nothing changed
      await expect(ms.connect(c).approve(id)).to.emit(ms, "OwnerReplaced").withArgs(a.address, d.address);
      expect(await ms.isOwner(a.address)).to.equal(false);
      expect(await ms.isOwner(d.address)).to.equal(true);
      expect(await ms.getOwners()).to.deep.equal([d.address, b.address, c.address]);
      await expect(ms.connect(a).propose(self, "0x")).to.be.revertedWithCustomError(ms, "NotOwner");
    });

    it("refuses a zero address, an existing owner and a replaced address", async () => {
      const { ms, a, b, c, d } = await loadFixture(setup);
      const self = await ms.getAddress();
      const run = async (data) => {
        const { id } = await propose(ms, b, self, data);
        return ms.connect(c).approve(id);
      };
      await expect(run(encodeCall(ms.interface, "replaceOwner", [a.address, ethers.ZeroAddress]))).to.be.revertedWithCustomError(ms, "InvalidOwner");
      await expect(run(replace(ms, a, c))).to.be.revertedWithCustomError(ms, "InvalidOwner");
      await expect(run(replace(ms, d, c))).to.be.revertedWithCustomError(ms, "NotOwner"); // d is not an owner
      await run(replace(ms, a, d));
      await expect(run(replace(ms, b, a))).to.be.revertedWithCustomError(ms, "InvalidOwner"); // a was replaced: never back
    });
  });
});
