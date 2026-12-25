// Page code of the verifier app. Bundled with ethers and merkle/lib.js by scripts/build-apps.js into
// dist/app.js. The configuration (networks, registry, known issuers, filter URL) is dist/config.js.
const { connect, verify } = require("./core");

const CONFIG = window.VERIFIER_CONFIG;
const $ = (id) => document.getElementById(id);
const state = { pdf: null, proof: null };
const connections = {};

function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e[k] = v;
  for (const c of children) e.append(c);
  return e;
}

const network = () => CONFIG.networks.find((n) => n.name === $("network").value);
const conn = (net) => (connections[net.name] ||= connect(net));
const when = (t) => new Date(t * 1000).toLocaleString(undefined, { dateStyle: "long", timeStyle: "medium" });

function showNetwork() {
  const net = network();
  $("issuer").replaceChildren(...net.issuers.map((i) => el("option", { value: i.address, textContent: `${i.name} (${i.address})` })));
  $("footer").textContent = `Reads only through ${net.filterUrl} (chainId ${net.chainId}) · registry ${net.registry}`;
}

function refresh() {
  $("go").disabled = !state.pdf;
  $("issuer-field").hidden = Boolean(state.proof);
  $("pdf-name").textContent = state.pdf ? `${state.pdf.name} (${state.pdf.bytes.length} bytes)` : "Choose or drop the PDF you received.";
  $("proof-name").textContent = state.proof ? state.proof.name : "No proof: the diploma was issued individually.";
}

// Reading a file is asynchronous: `reading` covers EVERY read still in progress, so Verify waits for all
// files chosen just before the click (never checks without the proof just selected), and no late read
// can hide a result that was shown after it.
let reading = Promise.resolve();

function readFile(input, kind) {
  const f = input.files[0];
  const job = (async () => {
    try {
      state[kind] = !f ? null : kind === "pdf"
        ? { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }
        : { name: f.name, text: await f.text() };
      $("result").hidden = true;
    } catch (err) {
      state[kind] = null;
      const box = $("result");
      box.className = "result error";
      box.replaceChildren(el("h2", { textContent: "FILE NOT READ" }), el("p", { textContent: `${f.name} could not be read (${err.message}). Choose it again.` }));
      box.hidden = false;
    }
    refresh();
  })();
  reading = Promise.all([reading, job]);
  return job;
}

function dropZone(zone, input) {
  zone.addEventListener("dragover", (e) => { e.preventDefault(); zone.classList.add("over"); });
  zone.addEventListener("dragleave", () => zone.classList.remove("over"));
  zone.addEventListener("drop", (e) => {
    e.preventDefault();
    zone.classList.remove("over");
    if (e.dataTransfer.files.length) {
      input.files = e.dataTransfer.files;
      input.dispatchEvent(new Event("change"));
    }
  });
}

const TITLES = {
  VALID: ["valid", "VALID", "This diploma was issued by a known issuer and is not revoked."],
  REVOKED: ["revoked", "REVOKED", "This diploma was issued, then revoked by its issuer."],
  UNKNOWN: ["invalid", "UNKNOWN / INVALID", "No matching record: the diploma was never issued, the file was modified, or the proof is wrong."],
  INVALID: ["invalid", "UNKNOWN / INVALID", "The proof file does not belong to this PDF or to this registry."],
  ERROR: ["error", "NETWORK ERROR", "The registry could not be reached, so nothing can be concluded. This is not a verdict on the diploma: try again later."],
};

function render(r) {
  const [cls, title, text] = TITLES[r.result];
  const rows = [["SHA-256 of the PDF", r.certHash, true]];
  if (r.onChain && (r.result === "VALID" || r.result === "REVOKED")) {
    rows.push(["Issuer", `${r.issuerName || "unknown issuer"}\n${r.onChain.issuer}`, false]);
    rows.push(["Issued at", when(r.onChain.issuedAt), false]);
    if (r.result === "REVOKED") rows.push(["Reason", r.onChain.reason, false]);
  }
  if (state.proof) rows.push(["Proof", state.proof.name, false]);
  if (r.onChainRoot) rows.push(["Root on chain", r.onChainRoot, true]);

  const dl = el("dl");
  for (const [k, v, mono] of rows) {
    dl.append(el("dt", { textContent: k }));
    const dd = el("dd", { className: mono ? "mono" : "" });
    v.split("\n").forEach((line, i) => { if (i) dd.append(el("br")); dd.append(line); });
    dl.append(dd);
  }
  const box = $("result");
  box.className = `result ${cls}`;
  box.replaceChildren(el("h2", { textContent: title }), el("p", { textContent: text }), dl);
  const extra = [...(r.result === "VALID" || r.result === "REVOKED" ? [] : r.problems), ...r.notes];
  if (extra.length) box.append(el("ul", { className: "problems" }, ...extra.map((p) => el("li", { textContent: p }))));
  box.hidden = false;
}

async function onSubmit(e) {
  e.preventDefault();
  await reading;
  if (!state.pdf) return;
  const box = $("result");
  box.className = "result busy";
  box.replaceChildren(el("p", { textContent: "Checking with the registry…" }));
  box.hidden = false;
  $("go").disabled = true;
  try {
    render(await verify(conn(network()), { pdfBytes: state.pdf.bytes, proofText: state.proof && state.proof.text, issuer: $("issuer").value }));
  } finally {
    $("go").disabled = !state.pdf;
  }
}

function start() {
  if (!CONFIG || !CONFIG.networks || !CONFIG.networks.length) {
    $("form").replaceChildren(el("p", { textContent: "No configuration: run `npm run build:apps` (it needs deployments/<network>.json)." }));
    return;
  }
  $("network").replaceChildren(...CONFIG.networks.map((n) => el("option", { value: n.name, textContent: n.label })));
  $("network").addEventListener("change", () => { showNetwork(); $("result").hidden = true; });
  $("pdf").addEventListener("change", () => readFile($("pdf"), "pdf"));
  $("proof").addEventListener("change", () => readFile($("proof"), "proof"));
  dropZone($("pdf-drop"), $("pdf"));
  dropZone($("proof-drop"), $("proof"));
  $("form").addEventListener("submit", onSubmit);
  $("clear").addEventListener("click", () => {
    // Clear the files, not the network: form.reset() would silently go back to the first network.
    const chosen = $("network").value;
    $("form").reset();
    $("network").value = chosen;
    Object.assign(state, { pdf: null, proof: null });
    $("result").hidden = true;
    showNetwork();
    refresh();
  });
  showNetwork();
  refresh();
}

start();
