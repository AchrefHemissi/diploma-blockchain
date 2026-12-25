// Reusable helpers for the 2-of-3 MultiSig (contracts/MultiSig.sol), for the scripts and later the apps.
// Each function takes the multisig as an ethers Contract (any runner) and the signer of ONE owner.
//   const { id } = await propose(multisig, owner1, registryAddress, data);   // owner1 approves too
//   await approve(multisig, owner2, id);                                      // 2nd approval runs the call
//   const p = await readProposal(multisig, id);                               // { executed, approvals, ... }
const { Interface } = require("ethers");

/** Encode a call, e.g. encodeCall(registry.interface, "grantRole", [role, account]). */
function encodeCall(iface, fn, args) {
  return (iface instanceof Interface ? iface : new Interface(iface)).encodeFunctionData(fn, args);
}

/**
 * Propose a call. The proposer's approval counts as the first one.
 * @returns {{id: bigint, receipt: object}}
 */
async function propose(multisig, owner, target, data, confirmations = 1) {
  const ms = multisig.connect(owner);
  const receipt = await (await ms.propose(target, data)).wait(confirmations);
  const log = receipt.logs.map((l) => safeParse(ms, l)).find((e) => e && e.name === "Proposed");
  if (!log) throw new Error("Proposed event not found in the receipt");
  return { id: log.args.id, receipt };
}

/**
 * Approve a proposal. The call runs in this same transaction when it is the 2nd approval.
 * @returns {{executed: boolean, receipt: object}}
 */
async function approve(multisig, owner, id, confirmations = 1) {
  const ms = multisig.connect(owner);
  const receipt = await (await ms.approve(id)).wait(confirmations);
  const executed = receipt.logs.map((l) => safeParse(ms, l)).some((e) => e && e.name === "Executed");
  return { executed, receipt };
}

/** Read a proposal: target, data, executed, number of approvals by CURRENT owners, who approved. */
async function readProposal(multisig, id) {
  const [target, data, executed, approvals] = await multisig.getProposal(id);
  const owners = await multisig.getOwners();
  const approvedBy = [];
  for (const o of owners) if (await multisig.approvedBy(id, o)) approvedBy.push(o);
  return { id: BigInt(id), target, data, executed, approvals: Number(approvals), approvedBy };
}

function safeParse(contract, log) {
  try {
    return contract.interface.parseLog(log);
  } catch {
    return null; // a log of another contract (for example an event of the target)
  }
}

module.exports = { encodeCall, propose, approve, readProposal };
