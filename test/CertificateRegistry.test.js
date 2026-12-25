const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture, time } = require("@nomicfoundation/hardhat-toolbox/network-helpers");
const { StandardMerkleTree } = require("@openzeppelin/merkle-tree");

// Status enum of ICertificateRegistry
const Status = { Unknown: 0n, Valid: 1n, Revoked: 2n };

// Fake SHA-256 of a diploma PDF
const h = (s) => ethers.sha256(ethers.toUtf8Bytes(s));
const tree = (hashes) => StandardMerkleTree.of(hashes.map((x) => [x]), ["bytes32"]);

// Delay of an admin handover: 3 days (same value as scripts/deploy.js)
const ADMIN_DELAY = 3 * 24 * 3600;

describe("CertificateRegistry", () => {
  async function deploy() {
    const [admin, issuer, outsider, issuer2] = await ethers.getSigners();
    const registry = await ethers.deployContract("CertificateRegistry", [ADMIN_DELAY, admin.address], admin);
    const ISSUER_ROLE = await registry.ISSUER_ROLE();
    await registry.grantRole(ISSUER_ROLE, issuer.address);
    await registry.grantRole(ISSUER_ROLE, issuer2.address);
    return { registry, admin, issuer, outsider, issuer2, ISSUER_ROLE };
  }

  // A 4-diploma class issued as batch 1 by `issuer`
  async function deployWithBatch() {
    const f = await deploy();
    const hashes = ["alice", "bob", "carol", "dave"].map(h);
    const t = tree(hashes);
    await f.registry.connect(f.issuer).issueBatch(t.root, hashes.length);
    return { ...f, hashes, t };
  }

  // ------------------------------------------------------- Required cases (README 5.3)

  it("1. issues a diploma", async () => {
    const { registry, issuer } = await loadFixture(deploy);
    const cert = h("diploma-1");
    await expect(registry.connect(issuer).issue(cert))
      .to.emit(registry, "CertificateIssued")
      .withArgs(cert, issuer.address);
    expect(await registry.certificates(issuer.address, cert)).to.equal(await time.latest());
  });

  it("2. rejects double issuance", async () => {
    const { registry, issuer } = await loadFixture(deploy);
    const cert = h("diploma-1");
    await registry.connect(issuer).issue(cert);
    await expect(registry.connect(issuer).issue(cert)).to.be.revertedWithCustomError(registry, "AlreadyIssued");
  });

  it("3. rejects issuance by an unauthorized account", async () => {
    const { registry, outsider, ISSUER_ROLE } = await loadFixture(deploy);
    await expect(registry.connect(outsider).issue(h("diploma-1")))
      .to.be.revertedWithCustomError(registry, "AccessControlUnauthorizedAccount")
      .withArgs(outsider.address, ISSUER_ROLE);
    await expect(registry.connect(outsider).issueBatch(h("root"), 4))
      .to.be.revertedWithCustomError(registry, "AccessControlUnauthorizedAccount")
      .withArgs(outsider.address, ISSUER_ROLE);
  });

  it("4. verifies a diploma (Valid), and an unknown or modified one (Unknown)", async () => {
    const { registry, issuer } = await loadFixture(deploy);
    const cert = h("diploma-1");
    await registry.connect(issuer).issue(cert);
    const issuedAt = await time.latest();

    const [status, who, at, reason] = await registry.verify(issuer.address, cert);
    expect(status).to.equal(Status.Valid);
    expect(who).to.equal(issuer.address);
    expect(at).to.equal(issuedAt);
    expect(reason).to.equal("");

    const unknown = await registry.verify(issuer.address, h("diploma-1 (modified)"));
    expect([...unknown]).to.deep.equal([Status.Unknown, ethers.ZeroAddress, 0n, ""]);
  });

  it("5. revokes a diploma", async () => {
    const { registry, issuer } = await loadFixture(deploy);
    const cert = h("diploma-1");
    await registry.connect(issuer).issue(cert);
    await expect(registry.connect(issuer).revoke(cert, "fraud"))
      .to.emit(registry, "CertificateRevoked")
      .withArgs(cert, issuer.address, "fraud");
    const r = await registry.revocations(issuer.address, cert);
    expect(r.revoked).to.equal(true);
    expect(r.reason).to.equal("fraud");
  });

  it("6. verifies a revoked diploma (Revoked + reason)", async () => {
    const { registry, issuer } = await loadFixture(deploy);
    const cert = h("diploma-1");
    await registry.connect(issuer).issue(cert);
    const issuedAt = await time.latest();
    await registry.connect(issuer).revoke(cert, "corrected");
    const [status, who, at, reason] = await registry.verify(issuer.address, cert);
    expect(status).to.equal(Status.Revoked);
    expect(who).to.equal(issuer.address);
    expect(at).to.equal(issuedAt);
    expect(reason).to.equal("corrected");
  });

  it("7. accepts a valid Merkle proof (every leaf of the batch)", async () => {
    const { registry, issuer, hashes, t } = await loadFixture(deployWithBatch);
    const issuedAt = await time.latest();
    for (const cert of hashes) {
      const [status, who, at, reason] = await registry.verifyBatch(1, cert, t.getProof([cert]));
      expect(status).to.equal(Status.Valid);
      expect(who).to.equal(issuer.address);
      expect(at).to.equal(issuedAt);
      expect(reason).to.equal("");
    }
  });

  it("8. rejects an incorrect Merkle proof (Unknown)", async () => {
    const { registry, hashes, t } = await loadFixture(deployWithBatch);
    const unknown = [Status.Unknown, ethers.ZeroAddress, 0n, ""];
    // proof of another leaf
    expect([...(await registry.verifyBatch(1, hashes[0], t.getProof([hashes[1]])))]).to.deep.equal(unknown);
    // hash not in the tree (modified PDF)
    expect([...(await registry.verifyBatch(1, h("mallory"), t.getProof([hashes[0]])))]).to.deep.equal(unknown);
    // empty proof
    expect([...(await registry.verifyBatch(1, hashes[0], []))]).to.deep.equal(unknown);
    // unknown batch ids, including 0
    expect([...(await registry.verifyBatch(0, hashes[0], t.getProof([hashes[0]])))]).to.deep.equal(unknown);
    expect([...(await registry.verifyBatch(2, hashes[0], t.getProof([hashes[0]])))]).to.deep.equal(unknown);
  });

  // ------------------------------------------------------- Extra cases (README 5.3)

  describe("extra cases", () => {
    it("rejects revocation by a non-original issuer (single and batch)", async () => {
      const { registry, issuer, issuer2, admin, hashes, t } = await loadFixture(deployWithBatch);
      const cert = h("diploma-1");
      await registry.connect(issuer).issue(cert);
      // records are per issuer: issuer2 never issued `cert`, so for issuer2 it is unknown
      await expect(registry.connect(issuer2).revoke(cert, "error")).to.be.revertedWithCustomError(
        registry,
        "UnknownCertificate"
      );
      await expect(
        registry.connect(issuer2).revokeFromBatch(1, hashes[0], t.getProof([hashes[0]]), "error")
      ).to.be.revertedWithCustomError(registry, "NotOriginalIssuer");
      // the admin has no ISSUER_ROLE, so it cannot revoke either
      await expect(registry.connect(admin).revoke(cert, "error")).to.be.revertedWithCustomError(
        registry,
        "AccessControlUnauthorizedAccount"
      );
      expect((await registry.verify(issuer.address, cert)).status).to.equal(Status.Valid);
    });

    it("revokes one diploma of a batch; the others stay valid", async () => {
      const { registry, issuer, hashes, t } = await loadFixture(deployWithBatch);
      await expect(registry.connect(issuer).revokeFromBatch(1, hashes[1], t.getProof([hashes[1]]), "fraud"))
        .to.emit(registry, "CertificateRevoked")
        .withArgs(hashes[1], issuer.address, "fraud");
      const [status, , , reason] = await registry.verifyBatch(1, hashes[1], t.getProof([hashes[1]]));
      expect(status).to.equal(Status.Revoked);
      expect(reason).to.equal("fraud");
      for (const cert of [hashes[0], hashes[2], hashes[3]]) {
        expect((await registry.verifyBatch(1, cert, t.getProof([cert]))).status).to.equal(Status.Valid);
      }
    });

    it("rejects revokeFromBatch with a wrong proof or an unknown batch", async () => {
      const { registry, issuer, hashes, t } = await loadFixture(deployWithBatch);
      await expect(
        registry.connect(issuer).revokeFromBatch(1, hashes[0], t.getProof([hashes[1]]), "error")
      ).to.be.revertedWithCustomError(registry, "InvalidProof");
      await expect(
        registry.connect(issuer).revokeFromBatch(1, h("mallory"), t.getProof([hashes[0]]), "error")
      ).to.be.revertedWithCustomError(registry, "InvalidProof");
      await expect(
        registry.connect(issuer).revokeFromBatch(2, hashes[0], t.getProof([hashes[0]]), "error")
      ).to.be.revertedWithCustomError(registry, "UnknownCertificate");
      await expect(
        registry.connect(issuer).revokeFromBatch(0, hashes[0], t.getProof([hashes[0]]), "error")
      ).to.be.revertedWithCustomError(registry, "UnknownCertificate");
    });

    it("rejects revocation of an unknown single diploma", async () => {
      const { registry, issuer } = await loadFixture(deploy);
      await expect(registry.connect(issuer).revoke(h("never issued"), "error")).to.be.revertedWithCustomError(
        registry,
        "UnknownCertificate"
      );
    });

    it("lets the admin grant and remove ISSUER_ROLE", async () => {
      const { registry, admin, outsider, ISSUER_ROLE } = await loadFixture(deploy);
      await expect(registry.connect(admin).grantRole(ISSUER_ROLE, outsider.address))
        .to.emit(registry, "RoleGranted")
        .withArgs(ISSUER_ROLE, outsider.address, admin.address);
      await registry.connect(outsider).issue(h("diploma-1"));

      await expect(registry.connect(admin).revokeRole(ISSUER_ROLE, outsider.address))
        .to.emit(registry, "RoleRevoked")
        .withArgs(ISSUER_ROLE, outsider.address, admin.address);
      expect(await registry.hasRole(ISSUER_ROLE, outsider.address)).to.equal(false);
      await expect(registry.connect(outsider).issue(h("diploma-2"))).to.be.revertedWithCustomError(
        registry,
        "AccessControlUnauthorizedAccount"
      );
      // without the role, the former issuer can no longer revoke its own diplomas
      await expect(registry.connect(outsider).revoke(h("diploma-1"), "error")).to.be.revertedWithCustomError(
        registry,
        "AccessControlUnauthorizedAccount"
      );
      // diplomas issued before the role was removed stay valid
      expect((await registry.verify(outsider.address, h("diploma-1"))).status).to.equal(Status.Valid);
    });

    it("lets only the admin manage roles", async () => {
      const { registry, issuer, outsider, ISSUER_ROLE } = await loadFixture(deploy);
      await expect(registry.connect(issuer).grantRole(ISSUER_ROLE, outsider.address))
        .to.be.revertedWithCustomError(registry, "AccessControlUnauthorizedAccount")
        .withArgs(issuer.address, ethers.ZeroHash);
    });

    it("emits BatchIssued with the right arguments and numbers batches from 1", async () => {
      const { registry, issuer } = await loadFixture(deploy);
      const t1 = tree(["a", "b"].map(h));
      const t2 = tree(["c", "d", "e"].map(h));
      expect(await registry.batchCount()).to.equal(0n);
      await expect(registry.connect(issuer).issueBatch(t1.root, 2))
        .to.emit(registry, "BatchIssued")
        .withArgs(1n, t1.root, 2n, issuer.address);
      await expect(registry.connect(issuer).issueBatch(t2.root, 3))
        .to.emit(registry, "BatchIssued")
        .withArgs(2n, t2.root, 3n, issuer.address);
      expect(await registry.batchCount()).to.equal(2n);
      const b = await registry.batches(2);
      expect(b.merkleRoot).to.equal(t2.root);
      expect(b.issuer).to.equal(issuer.address);
      expect(b.size).to.equal(3n);
      expect(b.issuedAt).to.equal(await time.latest());
    });

    it("returns the batch id from issueBatch", async () => {
      const { registry, issuer } = await loadFixture(deploy);
      const t1 = tree(["a", "b"].map(h));
      expect(await registry.connect(issuer).issueBatch.staticCall(t1.root, 2)).to.equal(1n);
    });

    it("emits events with the right arguments (issue, revoke)", async () => {
      const { registry, issuer } = await loadFixture(deploy);
      const cert = h("diploma-1");
      await expect(registry.connect(issuer).issue(cert))
        .to.emit(registry, "CertificateIssued")
        .withArgs(cert, issuer.address);
      await expect(registry.connect(issuer).revoke(cert, "corrected"))
        .to.emit(registry, "CertificateRevoked")
        .withArgs(cert, issuer.address, "corrected");
      expect((await registry.verify(issuer.address, cert)).status).to.equal(Status.Revoked);
    });
  });

  // ------------------------------------------------------- Additional cases

  describe("additional cases", () => {
    it("gives DEFAULT_ADMIN_ROLE only to the initial admin: the admin cannot issue", async () => {
      const { registry, admin, ISSUER_ROLE } = await loadFixture(deploy);
      expect(await registry.hasRole(await registry.DEFAULT_ADMIN_ROLE(), admin.address)).to.equal(true);
      expect(await registry.hasRole(ISSUER_ROLE, admin.address)).to.equal(false);
      await expect(registry.connect(admin).issue(h("diploma-1")))
        .to.be.revertedWithCustomError(registry, "AccessControlUnauthorizedAccount")
        .withArgs(admin.address, ISSUER_ROLE);
      await expect(registry.connect(admin).issueBatch(h("root"), 4))
        .to.be.revertedWithCustomError(registry, "AccessControlUnauthorizedAccount")
        .withArgs(admin.address, ISSUER_ROLE);
    });

    it("rejects an empty Merkle root", async () => {
      const { registry, issuer } = await loadFixture(deploy);
      await expect(registry.connect(issuer).issueBatch(ethers.ZeroHash, 4)).to.be.revertedWithCustomError(
        registry,
        "EmptyRoot"
      );
      expect(await registry.batchCount()).to.equal(0n);
    });

    it("rejects a double revocation (single and batch)", async () => {
      const { registry, issuer, hashes, t } = await loadFixture(deployWithBatch);
      const cert = h("diploma-1");
      await registry.connect(issuer).issue(cert);
      await registry.connect(issuer).revoke(cert, "fraud");
      await expect(registry.connect(issuer).revoke(cert, "error")).to.be.revertedWithCustomError(
        registry,
        "AlreadyRevoked"
      );
      expect((await registry.verify(issuer.address, cert)).reason).to.equal("fraud");

      const proof = t.getProof([hashes[2]]);
      await registry.connect(issuer).revokeFromBatch(1, hashes[2], proof, "fraud");
      await expect(registry.connect(issuer).revokeFromBatch(1, hashes[2], proof, "error")).to.be.revertedWithCustomError(
        registry,
        "AlreadyRevoked"
      );
    });

    it("never lets an issuer re-issue a hash it revoked", async () => {
      const { registry, issuer } = await loadFixture(deploy);
      const cert = h("diploma-1");
      await registry.connect(issuer).issue(cert);
      await registry.connect(issuer).revoke(cert, "corrected");
      await expect(registry.connect(issuer).issue(cert)).to.be.revertedWithCustomError(registry, "AlreadyIssued");
      expect((await registry.verify(issuer.address, cert)).status).to.equal(Status.Revoked);
    });

    it("rejects an empty batch (size 0)", async () => {
      const { registry, issuer } = await loadFixture(deploy);
      await expect(registry.connect(issuer).issueBatch(h("root"), 0)).to.be.revertedWithCustomError(
        registry,
        "EmptyBatch"
      );
      expect(await registry.batchCount()).to.equal(0n);
    });

    it("keeps two issuers independent when the same hash is in both of their batches", async () => {
      const { registry, issuer, issuer2 } = await loadFixture(deploy);
      const shared = h("shared");
      const tA = tree([shared, h("a1"), h("a2")]);
      const tB = tree([shared, h("b1")]);
      await registry.connect(issuer).issueBatch(tA.root, 3); // batch 1
      await registry.connect(issuer2).issueBatch(tB.root, 2); // batch 2

      await registry.connect(issuer).revokeFromBatch(1, shared, tA.getProof([shared]), "fraud");

      const a = await registry.verifyBatch(1, shared, tA.getProof([shared]));
      expect(a.status).to.equal(Status.Revoked);
      expect(a.issuer).to.equal(issuer.address);
      const b = await registry.verifyBatch(2, shared, tB.getProof([shared]));
      expect(b.status).to.equal(Status.Valid);
      expect(b.issuer).to.equal(issuer2.address);
      expect(b.reason).to.equal("");

      // and issuer2 can still revoke its own copy
      await registry.connect(issuer2).revokeFromBatch(2, shared, tB.getProof([shared]), "withdrawn");
      expect((await registry.verifyBatch(2, shared, tB.getProof([shared]))).reason).to.equal("withdrawn");
    });

    it("matches the OpenZeppelin leaf convention (example proof from samples/)", async () => {
      const example = require("../samples/proofs/example.json");
      const { registry, issuer } = await loadFixture(deploy);
      await registry.connect(issuer).issueBatch(example.merkleRoot, 4);
      expect((await registry.verifyBatch(example.batchId, example.certHash, example.proof)).status).to.equal(
        Status.Valid
      );
    });
  });

  // ------------------------------------------------------- Security review

  describe("hash squatting between issuers", () => {
    it("lets an issuer issue its hash even if another issuer published it first", async () => {
      const { registry, issuer, issuer2 } = await loadFixture(deploy);
      const cert = h("diploma of university A");
      // issuer2 copies issuer's hash (e.g. seen in a pending transaction) and sends it first
      await registry.connect(issuer2).issue(cert);
      await expect(registry.connect(issuer).issue(cert))
        .to.emit(registry, "CertificateIssued")
        .withArgs(cert, issuer.address);

      const a = await registry.verify(issuer.address, cert);
      expect(a.status).to.equal(Status.Valid);
      expect(a.issuer_).to.equal(issuer.address);
    });

    it("answers Unknown when the diploma is checked against the wrong issuer", async () => {
      const { registry, issuer, issuer2 } = await loadFixture(deploy);
      const cert = h("diploma-1");
      await registry.connect(issuer).issue(cert);
      expect([...(await registry.verify(issuer2.address, cert))]).to.deep.equal([
        Status.Unknown,
        ethers.ZeroAddress,
        0n,
        "",
      ]);
    });

    it("keeps revocations of a shared hash separate per issuer", async () => {
      const { registry, issuer, issuer2 } = await loadFixture(deploy);
      const cert = h("shared");
      await registry.connect(issuer).issue(cert);
      await registry.connect(issuer2).issue(cert);
      await registry.connect(issuer2).revoke(cert, "fraud");
      expect((await registry.verify(issuer2.address, cert)).status).to.equal(Status.Revoked);
      expect((await registry.verify(issuer.address, cert)).status).to.equal(Status.Valid);
    });
  });

  describe("admin safety", () => {
    it("has exactly one admin, with the handover delay set at deployment", async () => {
      const { registry, admin, outsider } = await loadFixture(deploy);
      expect(await registry.defaultAdmin()).to.equal(admin.address);
      expect(await registry.defaultAdminDelay()).to.equal(BigInt(ADMIN_DELAY));
      // a second admin cannot be added with grantRole
      await expect(
        registry.connect(admin).grantRole(await registry.DEFAULT_ADMIN_ROLE(), outsider.address)
      ).to.be.revertedWithCustomError(registry, "AccessControlEnforcedDefaultAdminRules");
    });

    it("hands the admin role over in two steps, only after the delay", async () => {
      const { registry, admin, outsider } = await loadFixture(deploy);
      const ADMIN = await registry.DEFAULT_ADMIN_ROLE();
      await registry.connect(admin).beginDefaultAdminTransfer(outsider.address);
      await expect(registry.connect(outsider).acceptDefaultAdminTransfer()).to.be.revertedWithCustomError(
        registry,
        "AccessControlEnforcedDefaultAdminDelay"
      );
      await time.increase(ADMIN_DELAY + 1);
      await registry.connect(outsider).acceptDefaultAdminTransfer();
      expect(await registry.defaultAdmin()).to.equal(outsider.address);
      expect(await registry.hasRole(ADMIN, admin.address)).to.equal(false);
    });

    it("lets the admin cancel a pending handover", async () => {
      const { registry, admin, outsider } = await loadFixture(deploy);
      await registry.connect(admin).beginDefaultAdminTransfer(outsider.address);
      await registry.connect(admin).cancelDefaultAdminTransfer();
      await time.increase(ADMIN_DELAY + 1);
      await expect(registry.connect(outsider).acceptDefaultAdminTransfer()).to.be.revertedWithCustomError(
        registry,
        "AccessControlInvalidDefaultAdmin"
      );
      expect(await registry.defaultAdmin()).to.equal(admin.address);
    });

    it("never lets one account be admin and issuer", async () => {
      const { registry, admin, issuer, ISSUER_ROLE } = await loadFixture(deploy);
      await expect(registry.connect(admin).grantRole(ISSUER_ROLE, admin.address)).to.be.revertedWithCustomError(
        registry,
        "AdminCannotBeIssuer"
      );
      // an issuer cannot become the admin either
      await registry.connect(admin).beginDefaultAdminTransfer(issuer.address);
      await time.increase(ADMIN_DELAY + 1);
      await expect(registry.connect(issuer).acceptDefaultAdminTransfer()).to.be.revertedWithCustomError(
        registry,
        "AdminCannotBeIssuer"
      );
    });
  });
});
