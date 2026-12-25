// Logic of the verifier app, without any page code, so the tests can run it in Node
// (test/apps.test.js). The page (main.js) only reads files and shows the result.
const { JsonRpcProvider, Contract } = require("ethers");
const lib = require("../../merkle/lib");

/**
 * A read-only connection to one network of the config (built by scripts/build-apps.js):
 *   { name, label, chainId, filterUrl, registry, issuers: [{ name, address }] }
 * It only ever talks to `filterUrl`, the RPC filter in front of the Verifier node.
 */
function connect(net) {
  const provider = new JsonRpcProvider(net.filterUrl, net.chainId, { staticNetwork: true });
  return { net, provider, registry: new Contract(net.registry, lib.REGISTRY_ABI, provider) };
}

/** The name of a known issuer, or null. */
function issuerName(net, address) {
  const hit = net.issuers.find((i) => lib.sameAddress(i.address, address));
  return hit ? hit.name : null;
}

/**
 * Verify a diploma.
 * @param conn       from connect() (tests may pass their own { net, provider, registry })
 * @param pdfBytes   the PDF as a Uint8Array (hashed here, never sent anywhere)
 * @param proofText  the JSON proof as text, or null for a diploma issued individually
 * @param issuer     for a diploma issued individually: the issuer address (default: first known issuer)
 * @returns {{ result: "VALID"|"REVOKED"|"UNKNOWN"|"INVALID"|"ERROR", certHash, problems: string[],
 *             notes: string[], onChain?, onChainRoot?, issuerName? }}
 *   ERROR means the network could not answer: it never counts as "invalid".
 */
async function verify(conn, { pdfBytes, proofText, issuer }) {
  const { net } = conn;
  const certHash = lib.hashBytes(pdfBytes);
  let proof;
  if (proofText) {
    try {
      proof = JSON.parse(proofText);
    } catch (e) {
      return { result: "INVALID", certHash, problems: [`The proof file is not valid JSON (${e.message}).`], notes: [] };
    }
  }
  const config = { chainId: net.chainId, contractAddress: net.registry, knownIssuers: net.issuers.map((i) => i.address) };
  try {
    const nodeChain = Number(await conn.provider.send("eth_chainId", []));
    if (nodeChain !== net.chainId) {
      return { result: "ERROR", certHash, problems: [`The node answers for chainId ${nodeChain}, not ${net.chainId}: wrong address in the configuration.`], notes: [] };
    }
    const r = await lib.verifyDiploma({ registry: conn.registry, certHash, proof, issuer: issuer || config.knownIssuers[0], config });
    return { ...r, certHash, issuerName: r.onChain ? issuerName(net, r.onChain.issuer) : null };
  } catch (e) {
    return { result: "ERROR", certHash, problems: [lib.explainError(e).message], notes: [] };
  }
}

module.exports = { connect, verify, issuerName };
