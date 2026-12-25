// The two applications (GUIDE §7): the verifier logic and its build, and the HTTP API of the issuer
// server, on the Hardhat network with the 12 sample diplomas and the version 3 deployment.
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture } = require("@nomicfoundation/hardhat-toolbox/network-helpers");
const lib = require("../merkle/lib");
const { REGISTRY_ABI, MULTISIG_ABI } = require("../merkle/abi");
const { encodeCall, propose, approve } = require("../scripts/lib/multisig");
const core = require("../apps/verifier/core");
const { verifierConfig, buildVerifier } = require("../scripts/build-apps");
const { createIssuerServer } = require("../apps/issuer/server");

const ROOT = path.join(__dirname, "..");
const DIPLOMAS = path.join(ROOT, "samples", "diplomas");
const CHAIN_ID = 31337;
const OWNERS = ["university-issuer", "university-2", "university-3"];
const pdf = (n) => path.join(DIPLOMAS, `diploma-${String(n).padStart(2, "0")}.pdf`);
const upload = (...files) => files.map((f) => ({ name: path.basename(f), data: fs.readFileSync(f).toString("base64") }));
const ALL = Array.from({ length: 12 }, (_, i) => pdf(i + 1));

const tmpDirs = [];
const tmp = (prefix) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(d);
  return d;
};

describe("Applications", () => {
  after(() => tmpDirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

  // Version 3 deployment, the context the scripts use, and a verifier connection.
  async function deploy() {
    const [m1, m2, m3, u1, u2, u3] = await ethers.getSigners();
    const ministry = await ethers.deployContract("MultiSig", [[m1.address, m2.address, m3.address]]);
    const university = await ethers.deployContract("MultiSig", [[u1.address, u2.address, u3.address]]);
    const registry = await ethers.deployContract("CertificateRegistry", [3 * 24 * 3600, await ministry.getAddress()], m1);
    const regAddr = await registry.getAddress();
    const uniAddr = await university.getAddress();
    const { id } = await propose(ministry, m1, regAddr, encodeCall(registry.interface, "grantRole", [await registry.ISSUER_ROLE(), uniAddr]));
    await approve(ministry, m2, id);

    const deployment = { address: regAddr, universityMultisig: uniAddr, chainId: CHAIN_ID };
    const ctx = {
      net: "hardhat",
      chainId: CHAIN_ID,
      deployment,
      provider: ethers.provider,
      registry: new ethers.Contract(regAddr, REGISTRY_ABI, ethers.provider),
      multisig: new ethers.Contract(uniAddr, MULTISIG_ABI, ethers.provider),
      confirmations: 1,
      log: () => {},
    };
    const signers = { "university-issuer": u1, "university-2": u2, "university-3": u3 };
    const net = { name: "hardhat", label: "test", chainId: CHAIN_ID, filterUrl: "unused", registry: regAddr, issuers: [{ name: "University (multisig)", address: uniAddr }] };
    const conn = { net, provider: ethers.provider, registry: ctx.registry };
    return { ctx, deployment, signers, conn, uniAddr };
  }

  // An issuer server on a free port, with its own proofs folder.
  async function startServer(f, { owners = OWNERS, contextFor } = {}) {
    const proofsRoot = tmp("app-proofs-");
    const server = createIssuerServer({
      networks: [{ name: "hardhat", deployment: f.deployment, owners }],
      contextFor: contextFor || (async () => ({ ...f.ctx, proofsRoot })),
      signerFor: async (_ctx, name) => f.signers[name],
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const port = server.address().port;
    // Raw request, so the tests can set any Host or Origin header.
    const request = (method, pathname, body, headers = {}) =>
      new Promise((resolve, reject) => {
        const data = body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body);
        const req = http.request({ host: "127.0.0.1", port, path: pathname, method, headers: { Host: `127.0.0.1:${port}`, ...(data ? { "Content-Type": "application/json" } : {}), ...headers } }, (res) => {
          let t = "";
          res.on("data", (c) => (t += c));
          res.on("end", () => { let json; try { json = JSON.parse(t); } catch {} resolve({ status: res.statusCode, json, text: t, headers: res.headers }); });
        });
        req.on("error", reject);
        if (data) req.write(data);
        req.end();
      });
    const post = (pathname, body, headers) => request("POST", pathname, body, headers);
    const get = (pathname, headers) => request("GET", pathname, undefined, headers);
    return { server, port, post, get, proofsRoot, stop: () => new Promise((r) => server.close(r)) };
  }

  // ------------------------------------------------------------------ verifier

  describe("verifier app", () => {
    it("builds its configuration from config/ and deployments/ (filter URL, registry, known issuer)", () => {
      const root = tmp("cfg-");
      fs.mkdirSync(path.join(root, "config"));
      fs.mkdirSync(path.join(root, "deployments"));
      fs.copyFileSync(path.join(ROOT, "config", "networks.json"), path.join(root, "config", "networks.json"));
      fs.copyFileSync(path.join(ROOT, "deployments", "clique.json"), path.join(root, "deployments", "clique.json"));
      const { networks } = verifierConfig(root);
      const d = require("../deployments/clique.json");
      expect(networks).to.have.length(1);
      expect(networks[0]).to.deep.include({ name: "clique", chainId: 43, filterUrl: "http://127.0.0.1:9080", registry: d.address });
      expect(networks[0].issuers).to.deep.equal([{ name: "University (multisig)", address: d.universityMultisig }]);
    });

    it("bundles the page for the browser", async () => {
      const outdir = tmp("bundle-");
      const { app, config } = await buildVerifier({ outdir });
      expect(fs.statSync(app).size).to.be.greaterThan(100000);
      expect(fs.readFileSync(config, "utf8")).to.match(/^\/\/ Generated[\s\S]*window\.VERIFIER_CONFIG = /);
    });

    it("answers VALID, REVOKED, UNKNOWN / INVALID like the scripts", async () => {
      const f = await loadFixture(deploy);
      const iss = require("../scripts/lib/issuance");
      const ctx = { ...f.ctx, proofsRoot: tmp("v-proofs-") };
      iss.savePending(ctx, iss.buildBatch(DIPLOMAS));
      const b = iss.buildBatch(DIPLOMAS);
      const res = await iss.approveProposal(ctx, f.signers["university-2"], await iss.proposeCall(ctx, f.signers["university-issuer"], "issueBatch", [b.root, b.size]), { pdfs: DIPLOMAS });
      const proofText = (n) => fs.readFileSync(path.join(res.proofs.dir, `diploma-${String(n).padStart(2, "0")}.json`), "utf8");
      const bytes = (n) => new Uint8Array(fs.readFileSync(pdf(n)));

      const ok = await core.verify(f.conn, { pdfBytes: bytes(3), proofText: proofText(3) });
      expect(ok.result).to.equal("VALID");
      expect(ok.issuerName).to.equal("University (multisig)");

      const call = iss.revocationCall(ctx, { pdf: pdf(5), reason: "withdrawn", proof: JSON.parse(proofText(5)) });
      await iss.approveProposal(ctx, f.signers["university-3"], await iss.proposeCall(ctx, f.signers["university-issuer"], call.fn, call.args));
      const rev = await core.verify(f.conn, { pdfBytes: bytes(5), proofText: proofText(5) });
      expect(rev.result).to.equal("REVOKED");
      expect(rev.onChain.reason).to.equal("withdrawn");

      const modified = bytes(3);
      modified[modified.length - 20] ^= 1;
      expect((await core.verify(f.conn, { pdfBytes: modified, proofText: proofText(3) })).result).to.equal("INVALID");
      expect((await core.verify(f.conn, { pdfBytes: bytes(3), proofText: proofText(4) })).result).to.equal("INVALID");
      expect((await core.verify(f.conn, { pdfBytes: bytes(3) })).result).to.equal("UNKNOWN"); // never issued alone
      expect((await core.verify(f.conn, { pdfBytes: bytes(3), proofText: "{ not json" })).problems[0]).to.match(/not valid JSON/);
    });

    it("reports a network error as ERROR, never as invalid", async () => {
      const f = await loadFixture(deploy);
      const conn = core.connect({ ...f.conn.net, filterUrl: "http://127.0.0.1:1" });
      const r = await core.verify(conn, { pdfBytes: new Uint8Array(fs.readFileSync(pdf(1))) });
      conn.provider.destroy();
      expect(r.result).to.equal("ERROR");
    });

    it("refuses a node on another chain", async () => {
      const f = await loadFixture(deploy);
      const conn = { ...f.conn, net: { ...f.conn.net, chainId: 43 } };
      const r = await core.verify(conn, { pdfBytes: new Uint8Array(fs.readFileSync(pdf(1))) });
      expect(r.result).to.equal("ERROR");
      expect(r.problems[0]).to.match(/chainId 31337, not 43/);
    });
  });

  // ------------------------------------------------------------------ issuer server

  describe("issuer server", () => {
    it("lists the networks and the owners whose key is on this machine", async () => {
      const f = await loadFixture(deploy);
      const s = await startServer(f, { owners: ["university-2"] });
      const r = await s.get("/api/networks");
      await s.stop();
      expect(r.status).to.equal(200);
      expect(r.json.networks[0]).to.deep.include({ name: "hardhat", registry: f.deployment.address, owners: ["university-2"] });
    });

    it("previews hashes and the root, and names duplicate files", async () => {
      const f = await loadFixture(deploy);
      const s = await startServer(f);
      const ok = await s.post("/api/preview", { files: upload(...ALL) });
      const d = tmp("dup-");
      fs.copyFileSync(pdf(1), path.join(d, "copy.pdf"));
      const dup = await s.post("/api/preview", { files: upload(pdf(1), path.join(d, "copy.pdf")) });
      await s.stop();
      expect(ok.json.root).to.equal(lib.buildTree(lib.hashFolder(DIPLOMAS)).root);
      expect(ok.json.files).to.have.length(12);
      expect(dup.status).to.equal(400);
      expect(dup.json.error).to.match(/copy\.pdf = diploma-01\.pdf/); // files are sorted by name
    });

    it("issues a class with two owners, refuses wrong PDFs, serves the proofs", async () => {
      const f = await loadFixture(deploy);
      const s = await startServer(f);
      const p = await s.post("/api/propose", { net: "hardhat", as: "university-issuer", action: "issueBatch", files: upload(...ALL) });
      expect(p.status).to.equal(200);
      expect(p.json.description).to.match(/^issueBatch\(root 0x[0-9a-f]{64}, 12 diplomas\)$/);
      expect(fs.existsSync(path.join(s.proofsRoot, "pending", `${p.json.root}.json`))).to.equal(true); // tree saved before sending

      const list = await s.get("/api/proposals?net=hardhat");
      expect(list.json.proposals[0]).to.deep.include({ id: p.json.id, executed: false, approvals: 1 });

      const own = await s.post("/api/approve", { net: "hardhat", as: "university-issuer", id: p.json.id, files: upload(...ALL) });
      expect(own.status).to.equal(400);
      expect(own.json.error).to.match(/a different owner must approve/);

      const wrong = await s.post("/api/approve", { net: "hardhat", as: "university-2", id: p.json.id, files: upload(...ALL.slice(0, 11)) });
      expect(wrong.status).to.equal(400);
      expect(wrong.json.error).to.match(/^REFUSED: the selected PDFs give root/);
      expect(wrong.json.error).to.not.include(os.tmpdir()); // no temporary path reaches the page

      const none = await s.post("/api/approve", { net: "hardhat", as: "university-2", id: p.json.id, files: [] });
      expect(none.json.error).to.match(/select its PDFs/);

      const a = await s.post("/api/approve", { net: "hardhat", as: "university-2", id: p.json.id, files: upload(...ALL) });
      expect(a.status).to.equal(200);
      expect(a.json.executed).to.equal(true);
      expect(a.json.events[0]).to.deep.include({ name: "BatchIssued", batchId: 1, size: 12 });
      expect(a.json.proofs.files).to.have.length(12);

      const proof = await s.get(a.json.proofs.files[2].url);
      expect(proof.headers["content-disposition"]).to.equal('attachment; filename="diploma-03.json"');
      const v = await core.verify(f.conn, { pdfBytes: new Uint8Array(fs.readFileSync(pdf(3))), proofText: proof.text });
      expect(v.result).to.equal("VALID");

      const batches = await s.get("/api/batches?net=hardhat");
      expect(batches.json.batches[0].batchId).to.equal(1);
      expect(batches.json.batches[0].files.map((x) => x.file)).to.not.include("tree.json");
      await s.stop();
    });

    it("issues and revokes one diploma", async () => {
      const f = await loadFixture(deploy);
      const s = await startServer(f);
      const p = await s.post("/api/propose", { net: "hardhat", as: "university-issuer", action: "issue", files: upload(pdf(12)) });
      expect(p.json.files[0].certHash).to.equal(lib.hashFile(pdf(12)));
      const otherPdf = await s.post("/api/approve", { net: "hardhat", as: "university-3", id: p.json.id, files: upload(pdf(11)) });
      expect(otherPdf.json.error).to.match(/^REFUSED/);
      const noPdf = await s.post("/api/approve", { net: "hardhat", as: "university-3", id: p.json.id, files: [] });
      expect(noPdf.json.error).to.match(/Select the PDF of this proposal/);
      expect((await s.post("/api/approve", { net: "hardhat", as: "university-3", id: p.json.id, files: upload(pdf(12)) })).json.executed).to.equal(true);
      expect((await core.verify(f.conn, { pdfBytes: new Uint8Array(fs.readFileSync(pdf(12))) })).result).to.equal("VALID");

      const bad = await s.post("/api/propose", { net: "hardhat", as: "university-issuer", action: "revoke", files: upload(pdf(12)), reason: "cheating" });
      expect(bad.json.error).to.match(/Invalid reason/);
      const r = await s.post("/api/propose", { net: "hardhat", as: "university-issuer", action: "revoke", files: upload(pdf(12)), reason: "corrected" });
      await s.post("/api/approve", { net: "hardhat", as: "university-2", id: r.json.id, files: upload(pdf(12)) });
      const v = await core.verify(f.conn, { pdfBytes: new Uint8Array(fs.readFileSync(pdf(12))) });
      expect(v.result).to.equal("REVOKED");
      expect(v.onChain.reason).to.equal("corrected");

      const again = await s.post("/api/propose", { net: "hardhat", as: "university-issuer", action: "issue", files: upload(pdf(12)) });
      expect(again.json.error).to.match(/already issued/);
      await s.stop();
    });

    it("refuses requests from another site, non-JSON posts and a foreign Host", async () => {
      const f = await loadFixture(deploy);
      const s = await startServer(f);
      const body = { files: upload(pdf(1)) };
      expect((await s.post("/api/preview", body, { Origin: "http://evil.example" })).status).to.equal(403);
      expect((await s.post("/api/preview", body, { Origin: `http://localhost:${s.port}` })).status).to.equal(200);
      expect((await s.post("/api/preview", JSON.stringify(body), { "Content-Type": "text/plain" })).status).to.equal(415);
      expect((await s.get("/api/networks", { Host: `evil.example:${s.port}` })).status).to.equal(403);
      expect((await s.get("/api/networks", { Host: `localhost:${s.port}` })).status).to.equal(200);
      await s.stop();
    });

    it("refuses an owner without a key, bad file names and paths outside the proofs", async () => {
      const f = await loadFixture(deploy);
      const s = await startServer(f, { owners: ["university-issuer"] });
      const noKey = await s.post("/api/propose", { net: "hardhat", as: "university-2", action: "issue", files: upload(pdf(1)) });
      expect(noKey.json.error).to.match(/No key for university-2/);
      const badName = await s.post("/api/preview", { files: [{ name: "../../x.exe", data: "" }] });
      expect(badName.status).to.equal(400);
      expect((await s.get("/proofs/hardhat/batch-1/..%2F..%2Fpackage.json")).status).to.equal(404);
      expect((await s.get("/proofs/hardhat/batch-1/tree.json")).status).to.equal(404);
      expect((await s.get("/server.js")).status).to.equal(404);
      await s.stop();
    });

    it("reports an unreachable node as a network error (502)", async () => {
      const f = await loadFixture(deploy);
      const s = await startServer(f, {
        contextFor: async () => { const e = new Error("Cannot reach the node: connect ECONNREFUSED"); e.kind = "network"; throw e; },
      });
      const r = await s.get("/api/proposals?net=hardhat");
      await s.stop();
      expect(r.status).to.equal(502);
      expect(r.json.kind).to.equal("network");
    });
  });
});
