// Regenerates samples/proofs/example.json from a real 4-leaf StandardMerkleTree.
const fs = require("fs");
const path = require("path");
const { StandardMerkleTree } = require("@openzeppelin/merkle-tree");
const { sha256, toUtf8Bytes } = require("ethers");

const hashes = ["diploma-1", "diploma-2", "diploma-3", "diploma-4"].map((s) => sha256(toUtf8Bytes(s)));
const tree = StandardMerkleTree.of(hashes.map((h) => [h]), ["bytes32"]);
const proof = tree.getProof([hashes[1]]);
const out = {
  version: 1,
  batchId: 1,
  certHash: hashes[1],
  proof,
  merkleRoot: tree.root,
  contractAddress: "0x5FbDB2315678afecb367f032d93F642f64180aa3",
  chainId: 43,
  issuer: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
};
fs.writeFileSync(path.join(__dirname, "../samples/proofs/example.json"), JSON.stringify(out, null, 2) + "\n");
