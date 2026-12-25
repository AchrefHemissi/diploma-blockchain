// Shared Merkle and verification functions (GUIDE §6 and §7), used by merkle/*.js, scripts/*.js and later
// by the apps. Everything here also works in a browser, except hashFile and hashFolder (they read files).
//
// Convention (must match the contract, see ICertificateRegistry.sol):
//   certHash = SHA-256 of the PDF bytes, as bytes32
//   tree     = OpenZeppelin StandardMerkleTree, leaf type ["bytes32"]
//              (leaf = keccak256(keccak256(abi.encode(certHash))), sorted pairs)
const { StandardMerkleTree } = require("@openzeppelin/merkle-tree");
const { sha256, getAddress, isAddress, isHexString, Interface } = require("ethers");
const { REGISTRY_ABI, MULTISIG_ABI } = require("./abi");

const LEAF_TYPE = ["bytes32"];
const PROOF_VERSION = 1;
/** Field order of a JSON proof, exactly as in samples/proofs/example.json. */
const PROOF_FIELDS = ["version", "batchId", "certHash", "proof", "merkleRoot", "contractAddress", "chainId", "issuer"];
/** The only reasons the registry accepts for a revocation. */
const REASONS = ["corrected", "fraud", "error", "withdrawn"];
/** Status enum of the registry: 0, 1, 2. */
const STATUS = ["UNKNOWN", "VALID", "REVOKED"];

const registryInterface = new Interface(REGISTRY_ABI);
const multisigInterface = new Interface(MULTISIG_ABI);

// ------------------------------------------------------------------ Hashing

/** SHA-256 of some bytes (Uint8Array or Buffer), as a 0x-prefixed bytes32. */
function hashBytes(bytes) {
  return sha256(bytes);
}

/** SHA-256 of a file, as bytes32. Node only. */
function hashFile(file) {
  return hashBytes(require("fs").readFileSync(file));
}

/** Every .pdf of a folder, sorted by name: [{ file, path, certHash }]. Node only. */
function hashFolder(folder) {
  const fs = require("fs");
  const path = require("path");
  return fs
    .readdirSync(folder)
    .filter((f) => f.toLowerCase().endsWith(".pdf"))
    .sort()
    .map((f) => ({ file: f, path: path.join(folder, f), certHash: hashFile(path.join(folder, f)) }));
}

// ------------------------------------------------------------------ Tree

/**
 * Build the tree of a class. `entries` is [{ file, certHash }].
 * Throws on an empty list, and on duplicate hashes, naming the files that are the same.
 * @returns {{ tree: StandardMerkleTree, root: string, size: number }}
 */
function buildTree(entries) {
  if (!entries || entries.length === 0) throw new Error("No diploma: the list is empty.");
  const byHash = new Map();
  for (const e of entries) {
    if (!isHexString(e.certHash, 32)) throw new Error(`${e.file}: not a bytes32 hash (${e.certHash})`);
    const k = e.certHash.toLowerCase();
    byHash.set(k, [...(byHash.get(k) || []), e.file]);
  }
  const dups = [...byHash.values()].filter((files) => files.length > 1);
  if (dups.length) {
    throw new Error(`Duplicate diplomas (same SHA-256, so the same file): ${dups.map((f) => f.join(" = ")).join("; ")}`);
  }
  const tree = StandardMerkleTree.of(entries.map((e) => [e.certHash]), LEAF_TYPE);
  return { tree, root: tree.root, size: entries.length };
}

/** Save and reload a tree (StandardMerkleTree dump format). */
const dumpTree = (tree) => tree.dump();
const loadTree = (dump) => StandardMerkleTree.load(dump);

/**
 * One JSON proof, in exactly the format of samples/proofs/example.json.
 * @param meta {{ batchId, contractAddress, chainId, issuer }}
 */
function makeProof(tree, certHash, { batchId, contractAddress, chainId, issuer }) {
  return {
    version: PROOF_VERSION,
    batchId: Number(batchId),
    certHash,
    proof: tree.getProof([certHash]),
    merkleRoot: tree.root,
    contractAddress: getAddress(contractAddress),
    chainId: Number(chainId),
    issuer: getAddress(issuer),
  };
}

/** One proof per entry: [{ file, proof }]. */
function makeProofs(tree, entries, meta) {
  return entries.map((e) => ({ file: e.file, proof: makeProof(tree, e.certHash, meta) }));
}

/** Text of a proof file, the same layout as example.json. */
const proofToText = (proof) => JSON.stringify(proof, PROOF_FIELDS, 2) + "\n";

// ------------------------------------------------------------------ Checks before any call

/** Problems with the shape of a proof object (empty list = well formed). */
function checkProofShape(p) {
  if (!p || typeof p !== "object" || Array.isArray(p)) return ["the proof file is not a JSON object"];
  const out = [];
  const missing = PROOF_FIELDS.filter((f) => !(f in p));
  if (missing.length) out.push(`missing field(s): ${missing.join(", ")}`);
  if ("version" in p && p.version !== PROOF_VERSION) out.push(`unsupported version ${p.version} (expected ${PROOF_VERSION})`);
  if ("batchId" in p && !(Number.isInteger(p.batchId) && p.batchId > 0)) out.push("batchId must be a positive integer");
  if ("certHash" in p && !isHexString(p.certHash, 32)) out.push("certHash must be a bytes32 hex string");
  if ("merkleRoot" in p && !isHexString(p.merkleRoot, 32)) out.push("merkleRoot must be a bytes32 hex string");
  if ("proof" in p && !(Array.isArray(p.proof) && p.proof.every((x) => isHexString(x, 32)))) {
    out.push("proof must be a list of bytes32 hex strings");
  }
  if ("contractAddress" in p && !isAddress(p.contractAddress)) out.push("contractAddress is not an address");
  if ("issuer" in p && !isAddress(p.issuer)) out.push("issuer is not an address");
  if ("chainId" in p && !Number.isInteger(p.chainId)) out.push("chainId must be an integer");
  return out;
}

const sameAddress = (a, b) => isAddress(a) && isAddress(b) && getAddress(a) === getAddress(b);

/**
 * Compare a proof with the PDF and with OUR configuration (never trust the file itself).
 * @param expected {{ certHash, chainId, contractAddress, knownIssuers: string[] }}
 * @returns {string[]} problems (empty = the proof may be sent to the contract)
 */
function checkProof(p, { certHash, chainId, contractAddress, knownIssuers }) {
  const shape = checkProofShape(p);
  if (shape.length) return shape;
  const out = [];
  if (p.certHash.toLowerCase() !== certHash.toLowerCase()) {
    out.push(`the PDF does not match this proof: its SHA-256 is ${certHash}, the proof is for ${p.certHash} (modified PDF, or the proof of another diploma)`);
  }
  if (p.chainId !== Number(chainId)) out.push(`wrong network: the proof is for chainId ${p.chainId}, ours is ${chainId}`);
  if (!sameAddress(p.contractAddress, contractAddress)) {
    out.push(`wrong contract: the proof names ${p.contractAddress}, our registry is ${contractAddress}`);
  }
  if (!knownIssuers.some((k) => sameAddress(k, p.issuer))) out.push(`unknown issuer ${p.issuer}: not in our list of known issuers`);
  return out;
}

/** Throws unless `reason` is one of REASONS. */
function checkReason(reason) {
  if (!REASONS.includes(reason)) throw new Error(`Invalid reason "${reason}": use one of ${REASONS.join(", ")}.`);
}

// ------------------------------------------------------------------ Reading the registry

/**
 * Read the status of a diploma. Single diploma: give `issuer`. Batch diploma: give `proof` (a proof object).
 * Never turns an error into a status: a network error is thrown, so it can never look like "invalid".
 * @param registry ethers Contract (REGISTRY_ABI) on a read-only provider
 * @returns {{ status: "UNKNOWN"|"VALID"|"REVOKED", issuer: string, issuedAt: number, reason: string }}
 */
async function readStatus(registry, { certHash, issuer, proof }) {
  const r = proof
    ? await registry.verifyBatch(proof.batchId, certHash, proof.proof)
    : await registry.verify(issuer, certHash);
  return { status: STATUS[Number(r[0])], issuer: r[1], issuedAt: Number(r[2]), reason: r[3] };
}

/**
 * The whole check of a diploma, as the verifier does it.
 *   1. With a proof: check it against the PDF and our config (no call if a check fails).
 *   2. Call verify(issuer, hash) or verifyBatch. The root is the one stored in the contract.
 *   3. A Valid or Revoked answer from an issuer that is not known is reported as invalid.
 * @param o {{ registry, certHash, proof?, issuer?, config: { chainId, contractAddress, knownIssuers } }}
 * @returns {{ result: "VALID"|"REVOKED"|"UNKNOWN"|"INVALID", problems: string[], onChain?: object, onChainRoot?: string, notes: string[] }}
 */
async function verifyDiploma({ registry, certHash, proof, issuer, config }) {
  const notes = [];
  if (proof) {
    const problems = checkProof(proof, { certHash, ...config });
    if (problems.length) return { result: "INVALID", problems, notes };
  }
  const who = proof ? proof.issuer : issuer || config.knownIssuers[0];
  const onChain = await readStatus(registry, { certHash, issuer: who, proof });
  let onChainRoot;
  if (proof) {
    onChainRoot = (await registry.batches(proof.batchId)).merkleRoot;
    if (onChainRoot.toLowerCase() !== proof.merkleRoot.toLowerCase()) {
      notes.push(`the merkleRoot written in the proof file (${proof.merkleRoot}) is not the one of batch ${proof.batchId} on chain (${onChainRoot}); only the on-chain root is used`);
    }
  }
  if (onChain.status === "UNKNOWN") {
    return { result: "UNKNOWN", problems: [proof ? "the Merkle proof does not match the root stored on chain, or the batch does not exist" : `no diploma with this hash issued by ${who}`], onChain, onChainRoot, notes };
  }
  if (!config.knownIssuers.some((k) => sameAddress(k, onChain.issuer))) {
    return { result: "INVALID", problems: [`issued by ${onChain.issuer}, which is not a known issuer`], onChain, onChainRoot, notes };
  }
  return { result: onChain.status, problems: [], onChain, onChainRoot, notes };
}

// ------------------------------------------------------------------ Errors

const MESSAGES = {
  AlreadyIssued: "This diploma was already issued by this issuer (a revoked diploma can never be issued again: a corrected PDF has a new hash).",
  AlreadyRevoked: "This diploma is already revoked.",
  UnknownCertificate: "Unknown diploma: this issuer never issued this hash individually, or the batch does not exist.",
  NotOriginalIssuer: "Only the issuer of this batch can revoke its diplomas.",
  InvalidProof: "The Merkle proof does not match the root of this batch.",
  InvalidReason: `Invalid reason: use one of ${REASONS.join(", ")}.`,
  EmptyRoot: "The Merkle root is zero.",
  EmptyBatch: "The batch is empty (size 0).",
  IssuerIsCompromised: "This issuer was marked as compromised and can never issue again.",
  AccessControlUnauthorizedAccount: "This account does not have the required role (only the University multisig holds ISSUER_ROLE).",
  NotOwner: "This account is not an owner of the multisig.",
  AlreadyApproved: "This owner already approved this proposal: a different owner must approve it.",
  AlreadyExecuted: "This proposal has already run.",
  UnknownProposal: "There is no proposal with this id.",
  NotApproved: "This owner has not approved this proposal.",
  InvalidTarget: "The target of the proposal is not a contract.",
  CallFailed: "The call failed without any error data.",
};

// Revert data of an ethers error, wherever the provider put it.
function revertData(e, depth = 0) {
  if (!e || depth > 5) return null;
  for (const v of [e.data, e.error && e.error.data, e.info && e.info.error && e.info.error.data]) {
    if (typeof v === "string" && isHexString(v) && v.length >= 10) return v;
    if (v && typeof v === "object" && typeof v.data === "string" && isHexString(v.data) && v.data.length >= 10) return v.data;
  }
  return revertData(e.error || e.cause || (e.info && e.info.error), depth + 1);
}

/**
 * Explain an error in plain words.
 * kind: "contract" (a revert of the registry or the multisig), "network" (node unreachable, timeout,
 * refused by the RPC filter...) or "other".
 * @returns {{ kind: string, name?: string, message: string }}
 */
function explainError(e) {
  const data = revertData(e);
  if (data) {
    for (const iface of [registryInterface, multisigInterface]) {
      try {
        const err = iface.parseError(data);
        if (err) return { kind: "contract", name: err.name, message: MESSAGES[err.name] || err.name };
      } catch {
        // not an error of this contract
      }
    }
    return { kind: "contract", message: `The transaction would revert (data ${data.slice(0, 10)}).` };
  }
  const code = e && e.code;
  const text = String((e && (e.shortMessage || e.message)) || e);
  if (["NETWORK_ERROR", "TIMEOUT", "SERVER_ERROR"].includes(code) || /ECONNREFUSED|ECONNRESET|ENOTFOUND|fetch failed|failed to fetch|NetworkError when attempting|Load failed|failed to detect network|socket hang up/i.test(text)) {
    return { kind: "network", message: `Cannot reach the node: ${text}` };
  }
  const rpc = e && e.info && e.info.error;
  if (rpc && typeof rpc.code === "number") return { kind: "network", message: `The node or the RPC filter refused the request: ${rpc.message} (code ${rpc.code})` };
  if (code === "BAD_DATA") return { kind: "network", message: "Empty answer: is there a registry at this address on this node?" };
  return { kind: "other", message: text };
}

module.exports = {
  LEAF_TYPE,
  PROOF_VERSION,
  PROOF_FIELDS,
  REASONS,
  STATUS,
  REGISTRY_ABI,
  MULTISIG_ABI,
  registryInterface,
  multisigInterface,
  hashBytes,
  hashFile,
  hashFolder,
  buildTree,
  dumpTree,
  loadTree,
  makeProof,
  makeProofs,
  proofToText,
  checkProofShape,
  checkProof,
  checkReason,
  readStatus,
  verifyDiploma,
  explainError,
  sameAddress,
};
