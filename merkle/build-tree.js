// Offline: builds the Merkle tree of a folder of diploma PDFs (GUIDE §6). Prints each file with its
// SHA-256, then the root. It sends nothing and writes nothing.
//   node merkle/build-tree.js <folder>
const { hashFolder, buildTree } = require("./lib");

const folder = process.argv[2];
if (!folder || process.argv.length > 3) {
  console.error("usage: node merkle/build-tree.js <folder of PDFs>");
  process.exit(2);
}

try {
  const entries = hashFolder(folder);
  const { root, size } = buildTree(entries);
  for (const e of entries) console.log(`${e.certHash}  ${e.file}`);
  console.log(`\n${size} diplomas`);
  console.log(`Merkle root: ${root}`);
} catch (e) {
  console.error(`Error: ${e.message}`);
  process.exit(1);
}
