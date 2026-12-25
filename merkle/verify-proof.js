// Verify a diploma as a recruiter does (GUIDE §7.2). Read only: no key, no transaction, no gas.
//   node merkle/verify-proof.js <pdf> [proof.json] --network <pow|clique|localhost> [--issuer <address>]
// On pow and clique it reads ONLY through the RPC filter of the Verifier (verifierFilter in
// config/networks.json). Checks, in this order:
//   1. with a proof: the PDF's SHA-256 equals certHash, and chainId, contractAddress and issuer match OUR
//      config/ and deployments/ files (the proof file itself is never trusted);
//   2. verify(issuer, hash) without a proof, verifyBatch(batchId, hash, proof) with one. The contract
//      uses the root it stores, never the root written in the file.
// Result: VALID, REVOKED (with the reason) or UNKNOWN / INVALID. A network error is shown as an error
// (exit code 3), never as "invalid".
const fs = require("fs");
const path = require("path");
const { isAddress, getAddress } = require("ethers");
const { hashFile, verifyDiploma, sameAddress } = require("./lib");
const { parseArgs, UsageError, makeContext, run } = require("../scripts/lib/cli");

const USAGE = `usage: node merkle/verify-proof.js <pdf> [proof.json] --network <pow|clique|localhost> [--issuer <address>]
  proof.json  the JSON proof of a batch diploma (without it: a diploma issued individually)
  --issuer    for a diploma issued individually: the issuer to check (default: the University multisig)
exit code: 0 VALID, 1 REVOKED or UNKNOWN / INVALID, 2 usage, 3 network error`;

const when = (t) => new Date(t * 1000).toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC");

run(async () => {
  const a = parseArgs(process.argv.slice(2), { flags: ["network", "issuer"] });
  if (a._.length < 1 || a._.length > 2) throw new UsageError("give a PDF, and optionally its JSON proof");
  const [pdf, proofFile] = a._;
  for (const f of a._) if (!fs.existsSync(f)) throw new UsageError(`${f} not found`);
  if (a.issuer && !isAddress(a.issuer)) throw new UsageError(`--issuer: ${a.issuer} is not an address`);
  if (a.issuer && proofFile) throw new UsageError("--issuer is for a diploma issued individually; a proof names its issuer");

  const certHash = hashFile(pdf);
  let proof;
  if (proofFile) {
    try {
      proof = JSON.parse(fs.readFileSync(proofFile, "utf8"));
    } catch (e) {
      console.log(`RESULT     UNKNOWN / INVALID\n  - ${proofFile} is not valid JSON (${e.message})`);
      return 1;
    }
  }

  const ctx = await makeContext(a.network, { read: true });
  const { deployment } = ctx;
  const config = { chainId: ctx.chainId, contractAddress: deployment.address, knownIssuers: [deployment.universityMultisig] };
  const via = ctx.net === "localhost" ? "local node, no filter" : "RPC filter of the Verifier";
  const issuer = a.issuer ? getAddress(a.issuer) : deployment.universityMultisig;

  console.log(`PDF        ${path.basename(pdf)}`);
  console.log(`SHA-256    ${certHash}`);
  console.log(`Network    ${ctx.net} (chainId ${ctx.chainId}), read through ${ctx.url} (${via})`);
  console.log(`Registry   ${deployment.address}`);
  console.log(proof ? `Proof      ${path.basename(proofFile)}: batch ${proof.batchId}, ${Array.isArray(proof.proof) ? proof.proof.length : "?"} hashes` : `Proof      none: diploma issued individually, issuer ${issuer}`);

  const r = await verifyDiploma({ registry: ctx.registry, certHash, proof, issuer, config });
  if (r.onChainRoot) console.log(`Root       ${r.onChainRoot} (read from the contract)`);
  for (const n of r.notes) console.log(`Note       ${n}`);
  console.log("");

  if (r.result === "VALID" || r.result === "REVOKED") {
    const known = sameAddress(r.onChain.issuer, deployment.universityMultisig) ? " (University multisig, known issuer)" : "";
    console.log(`RESULT     ${r.result}`);
    console.log(`Issuer     ${r.onChain.issuer}${known}`);
    console.log(`Issued at  ${when(r.onChain.issuedAt)}`);
    if (r.result === "REVOKED") console.log(`Reason     ${r.onChain.reason}`);
    return r.result === "VALID" ? 0 : 1;
  }
  console.log("RESULT     UNKNOWN / INVALID");
  for (const p of r.problems) console.log(`  - ${p}`);
  return 1;
}, USAGE);
