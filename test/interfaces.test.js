const { expect } = require("chai");
const hre = require("hardhat");
const { StandardMerkleTree } = require("@openzeppelin/merkle-tree");
const example = require("../samples/proofs/example.json");

describe("frozen interfaces", () => {
  it("compiles, with ICertificateRegistry available", async () => {
    await hre.run("compile");
    const artifact = await hre.artifacts.readArtifact("ICertificateRegistry");
    const names = artifact.abi.map((x) => x.name);
    for (const n of ["issue", "issueBatch", "revoke", "revokeFromBatch", "verify", "verifyBatch"]) {
      expect(names).to.include(n);
    }
  });

  it("example.json proof verifies against its root", () => {
    expect(
      StandardMerkleTree.verify(example.merkleRoot, ["bytes32"], [example.certHash], example.proof)
    ).to.equal(true);
  });
});
