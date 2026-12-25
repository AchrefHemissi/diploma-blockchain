// Issuer app of the University (GUIDE §7.1): a small web server on 127.0.0.1 of the University machine.
// The owners' keys stay on disk (keys/, read by name with getWallet) and never reach the browser.
// The page picks PDFs; this server hashes them, builds the tree and proposes or approves through the
// University 2-of-3 multisig, with the same tested code as the scripts (scripts/lib/issuance.js).
//   npm run app:issuer    ->  http://127.0.0.1:8091
//
// Protection of a local server that can sign:
//   - it listens on 127.0.0.1 only;
//   - every request must have Host 127.0.0.1:<port> or localhost:<port> (no DNS rebinding);
//   - a POST must be JSON and come from this page (Origin absent or equal to this server), so another
//     web site open in the same browser cannot make it propose or approve anything.
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
const lib = require("../../merkle/lib");
const iss = require("../../scripts/lib/issuance");

const MAX_BODY = 32 * 1024 * 1024;
const PUBLIC = { "/": "index.html", "/app.js": "app.js", "/style.css": "style.css" };
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" };
const ACTIONS = ["issue", "issueBatch", "revoke"];

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Decoded uploads [{ name, bytes }]: safe PDF file names, no duplicates. */
function decodeFiles(files, { min = 1, max = Infinity } = {}) {
  if (!Array.isArray(files) || files.length < min || files.length > max) {
    throw new HttpError(400, max === 1 ? "Select exactly one PDF." : `Select at least ${min} PDF.`);
  }
  const seen = new Set();
  return files.map((f) => {
    const name = path.basename(String(f && f.name));
    if (!/^[\w.\- ()]+\.pdf$/i.test(name)) throw new HttpError(400, `Not an accepted PDF file name: ${name}`);
    if (seen.has(name)) throw new HttpError(400, `Two files are named ${name}.`);
    seen.add(name);
    return { name, bytes: Buffer.from(String(f.data || ""), "base64") };
  });
}

/**
 * Write the uploads to a temporary folder, run fn(folder, paths), always delete the folder.
 * The temporary path is replaced by "the selected PDFs" in messages, so it never reaches the page.
 */
async function withTempFiles(files, logs, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "issuer-"));
  const hide = (s) => String(s).split(`the PDFs in ${dir}`).join("the selected PDFs").split(dir + path.sep).join("").split(dir).join("the selected PDFs");
  try {
    const paths = files.map((f) => {
      const p = path.join(dir, f.name);
      fs.writeFileSync(p, f.bytes);
      return p;
    });
    return await fn(dir, paths);
  } catch (e) {
    e.message = hide(e.message);
    throw e;
  } finally {
    logs.forEach((l, i) => (logs[i] = hide(l)));
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function plainEvent(e) {
  const a = e.args;
  switch (e.name) {
    case "CertificateIssued": return { name: e.name, certHash: a.certHash, issuer: a.issuer };
    case "BatchIssued": return { name: e.name, batchId: Number(a.batchId), merkleRoot: a.merkleRoot, size: Number(a.size), issuer: a.issuer };
    case "CertificateRevoked": return { name: e.name, certHash: a.certHash, revokedBy: a.revokedBy, reason: a.reason };
    default: return { name: e.name };
  }
}

/**
 * @param opts.networks   [{ name, deployment, owners: [names whose key is available] }]
 * @param opts.contextFor async (net) => ctx (see scripts/lib/issuance.js)
 * @param opts.signerFor  async (ctx, ownerName) => signer
 */
function createIssuerServer({ networks, contextFor, signerFor }) {
  const byName = Object.fromEntries(networks.map((n) => [n.name, n]));
  let server;

  const allowedHosts = () => {
    const port = server.address().port;
    return [`127.0.0.1:${port}`, `localhost:${port}`];
  };

  async function context(net, logs) {
    const n = byName[net];
    if (!n) throw new HttpError(400, `Unknown network: ${net}`);
    const ctx = await contextFor(net);
    return { ...ctx, log: (m) => logs.push(m) }; // per request, to send the messages back to the page
  }

  async function signer(ctx, net, name) {
    if (!byName[net].owners.includes(name)) throw new HttpError(400, `No key for ${name} on this machine.`);
    return signerFor(ctx, name);
  }

  const proofUrl = (net, batchId, file) => `/proofs/${net}/batch-${batchId}/${encodeURIComponent(path.basename(file))}`;

  function listBatches(ctx, net) {
    if (!fs.existsSync(ctx.proofsRoot)) return [];
    return fs
      .readdirSync(ctx.proofsRoot)
      .map((d) => /^batch-(\d+)$/.exec(d))
      .filter(Boolean)
      .map((m) => Number(m[1]))
      .sort((a, b) => b - a)
      .map((batchId) => ({
        batchId,
        files: fs
          .readdirSync(path.join(ctx.proofsRoot, `batch-${batchId}`))
          .filter((f) => f.endsWith(".json") && f !== "tree.json")
          .sort()
          .map((f) => ({ file: f, url: proofUrl(net, batchId, f) })),
      }));
  }

  // ---------------------------------------------------------------- API

  const api = {
    "GET /api/networks": async () => ({
      networks: networks.map((n) => ({
        name: n.name,
        chainId: n.deployment.chainId,
        registry: n.deployment.address,
        universityMultisig: n.deployment.universityMultisig,
        owners: n.owners,
      })),
    }),

    "GET /api/proposals": async (q, logs) => {
      const ctx = await context(q.get("net"), logs);
      const count = Number(await ctx.multisig.proposalCount());
      const nameOf = ctx.nameOf || ((a) => a);
      const out = [];
      for (let id = count; id >= 1 && out.length < 25; id--) {
        try {
          const d = await iss.describeProposal(ctx, id);
          out.push({ id, fn: d.fn, text: d.text, executed: d.executed, approvals: d.approvals, approvedBy: d.approvedBy.map(nameOf) });
        } catch (e) {
          out.push({ id, error: e.message });
        }
      }
      return { proposals: out };
    },

    "GET /api/batches": async (q, logs) => {
      const net = q.get("net");
      return { batches: listBatches(await context(net, logs), net) };
    },

    // Hashes, and the root for several files. Sends nothing.
    "POST /api/preview": async (body) => {
      const files = decodeFiles(body.files);
      return withTempFiles(files, [], async (dir) => {
        const b = iss.buildBatch(dir);
        return { files: b.entries.map(({ file, certHash }) => ({ file, certHash })), root: b.root, size: b.size };
      });
    },

    "POST /api/propose": async (body, logs) => {
      if (!ACTIONS.includes(body.action)) throw new HttpError(400, `action must be one of ${ACTIONS.join(", ")}`);
      const ctx = await context(body.net, logs);
      const owner = await signer(ctx, body.net, body.as);
      const files = decodeFiles(body.files, body.action === "issueBatch" ? {} : { max: 1 });
      return withTempFiles(files, logs, async (dir, paths) => {
        let id;
        let extra = {};
        if (body.action === "issue") {
          const certHash = lib.hashFile(paths[0]);
          id = await iss.proposeCall(ctx, owner, "issue", [certHash]);
          extra = { files: [{ file: files[0].name, certHash }] };
        } else if (body.action === "issueBatch") {
          const batch = iss.buildBatch(dir);
          iss.savePending(ctx, batch); // the tree is on disk BEFORE anything is sent
          id = await iss.proposeCall(ctx, owner, "issueBatch", [batch.root, batch.size]);
          extra = { root: batch.root, files: batch.entries.map(({ file, certHash }) => ({ file, certHash })) };
        } else {
          const call = iss.revocationCall(ctx, { pdf: paths[0], reason: body.reason, proof: body.proof || undefined });
          id = await iss.proposeCall(ctx, owner, call.fn, call.args);
          extra = { files: [{ file: files[0].name, certHash: call.certHash }] };
        }
        const d = await iss.describeProposal(ctx, id);
        return { id, description: d.text, approvals: d.approvals, ...extra, log: logs };
      });
    },

    "POST /api/approve": async (body, logs) => {
      const ctx = await context(body.net, logs);
      const owner = await signer(ctx, body.net, body.as);
      const id = Number(body.id);
      if (!Number.isInteger(id) || id < 1) throw new HttpError(400, "Give a proposal id.");
      const d = await iss.describeProposal(ctx, id);
      const files = Array.isArray(body.files) && body.files.length ? decodeFiles(body.files, d.fn === "issueBatch" ? {} : { max: 1 }) : [];
      // The approver always checks what it signs (the scripts leave --pdf optional; the app does not).
      if (d.fn === "issueBatch" && !files.length) throw new HttpError(400, "This proposal issues a class: select its PDFs so the root can be checked before you approve.");
      if (!files.length) throw new HttpError(400, "Select the PDF of this proposal so its fingerprint can be checked before you approve.");
      return withTempFiles(files, logs, async (dir, paths) => {
        const res = await iss.approveProposal(ctx, owner, id, d.fn === "issueBatch" ? { pdfs: dir } : { pdf: paths[0] });
        const out = {
          executed: res.executed,
          blockNumber: res.receipt.blockNumber,
          gasUsed: res.receipt.gasUsed.toString(),
          events: res.events.map(plainEvent),
          log: logs,
        };
        if (res.proofs) {
          const batchId = Number(path.basename(res.proofs.dir).slice("batch-".length));
          out.proofs = { batchId, files: [...res.proofs.written, ...res.proofs.kept].sort().map((f) => ({ file: path.basename(f), url: proofUrl(body.net, batchId, f) })) };
        }
        return out;
      });
    },
  };

  // ---------------------------------------------------------------- HTTP

  function send(res, status, body, type = "application/json; charset=utf-8", extra = {}) {
    res.writeHead(status, { "Content-Type": type, "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store", ...extra });
    res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  }

  function readJson(req) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      req.on("data", (c) => {
        size += c.length;
        if (size > MAX_BODY) { reject(new HttpError(413, "Request too large.")); req.destroy(); } else chunks.push(c);
      });
      req.on("end", () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")); }
        catch { reject(new HttpError(400, "The request is not valid JSON.")); }
      });
      req.on("error", reject);
    });
  }

  async function handle(req, res) {
    const url = new URL(req.url, "http://local");
    if (!allowedHosts().includes(req.headers.host)) throw new HttpError(403, "Forbidden host.");

    if (req.method === "GET" && PUBLIC[url.pathname]) {
      const file = path.join(__dirname, "public", PUBLIC[url.pathname]);
      return send(res, 200, fs.readFileSync(file), TYPES[path.extname(file)]);
    }

    const proof = /^\/proofs\/([a-z]+)\/batch-(\d+)\/([\w.\- ()%]+\.json)$/.exec(url.pathname);
    if (req.method === "GET" && proof) {
      const [, net, batchId, encoded] = proof;
      const file = path.basename(decodeURIComponent(encoded));
      if (!byName[net] || file === "tree.json") throw new HttpError(404, "Not found.");
      const ctx = await contextFor(net);
      const p = path.join(ctx.proofsRoot, `batch-${batchId}`, file);
      if (!fs.existsSync(p)) throw new HttpError(404, "Not found.");
      return send(res, 200, fs.readFileSync(p), "application/json; charset=utf-8", { "Content-Disposition": `attachment; filename="${file}"` });
    }

    const route = api[`${req.method} ${url.pathname}`];
    if (!route) throw new HttpError(404, "Not found.");
    const logs = [];
    if (req.method === "POST") {
      const origin = req.headers.origin;
      if (origin !== undefined && !allowedHosts().map((h) => `http://${h}`).includes(origin)) throw new HttpError(403, "Requests from another site are refused.");
      if (!String(req.headers["content-type"] || "").startsWith("application/json")) throw new HttpError(415, "Send JSON.");
      return send(res, 200, await route(await readJson(req), logs));
    }
    return send(res, 200, await route(url.searchParams, logs));
  }

  server = http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      const kind = e.status ? "request" : e.kind || lib.explainError(e).kind;
      const status = e.status || (kind === "network" ? 502 : 400);
      send(res, status, { error: e.message, kind });
    });
  });
  return server;
}

module.exports = { createIssuerServer };

// ------------------------------------------------------------------ npm run app:issuer

if (require.main === module) {
  const { makeContext, ownerSigner, UNIVERSITY_OWNERS, ROOT } = require("../../scripts/lib/cli");
  const { loadKey } = require("../../config/load-keys");
  const PORT = Number(process.env.ISSUER_PORT || 8091);

  const networks = ["pow", "clique", "localhost"]
    .filter((n) => fs.existsSync(path.join(ROOT, "deployments", `${n}.json`)))
    .map((name) => ({
      name,
      deployment: JSON.parse(fs.readFileSync(path.join(ROOT, "deployments", `${name}.json`), "utf8")),
      owners: name === "localhost" ? UNIVERSITY_OWNERS : UNIVERSITY_OWNERS.filter((o) => loadKey(o)),
    }));
  const cache = {};
  const contextFor = async (net) => (cache[net] ||= await makeContext(net)); // a failed connection is not cached

  createIssuerServer({ networks, contextFor, signerFor: ownerSigner }).listen(PORT, "127.0.0.1", () => {
    console.log(`Issuer app: http://127.0.0.1:${PORT}`);
    for (const n of networks) console.log(`  ${n.name}: keys on this machine for ${n.owners.join(", ") || "no owner"}`);
  });
}
