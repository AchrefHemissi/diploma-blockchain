// Page code of the issuer app. Everything that signs runs in apps/issuer/server.js; this page only
// sends the chosen PDFs to that local server and shows the answers.
"use strict";

const $ = (id) => document.getElementById(id);
let NETWORKS = [];
let previewOk = false;

function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e[k] = v;
  for (const c of children) if (c !== null && c !== undefined) e.append(c);
  return e;
}

const net = () => $("network").value;
const owner = () => $("owner").value;
const mode = () => document.querySelector('input[name="mode"]:checked').value;
const CONFIRM_NOTE = () => (net() === "localhost" ? "" : " Waiting for 3 confirmations, this can take a minute.");

async function api(pathname, body) {
  const res = await fetch(pathname, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (!res.ok) {
    const e = new Error(data.error || `HTTP ${res.status}`);
    e.kind = data.kind;
    throw e;
  }
  return data;
}

function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const readFiles = (input) => Promise.all([...input.files].map(async (f) => ({ name: f.name, data: toBase64(await f.arrayBuffer()) })));

function message(box, kind, ...lines) {
  box.replaceChildren(el("div", { className: `msg ${kind}` }, ...lines.map((l) => (typeof l === "string" ? el("p", { textContent: l }) : l))));
}
function failure(box, e) {
  message(box, "bad", e.kind === "network" ? `Network error: ${e.message}` : e.message);
}

function hashTable(files, root) {
  const rows = files.map((f) => el("tr", {}, el("td", { textContent: f.file }), el("td", { className: "mono", textContent: f.certHash })));
  const table = el("table", {}, el("thead", {}, el("tr", {}, el("th", { textContent: "File" }), el("th", { textContent: "SHA-256" }))), el("tbody", {}, ...rows));
  return el("div", {}, el("div", { className: "table-wrap" }, table), root ? el("p", { className: "mono", textContent: `Merkle root (${files.length} diplomas): ${root}` }) : null);
}

// ------------------------------------------------------------------ network and owner

function showNetwork() {
  const n = NETWORKS.find((x) => x.name === net());
  $("owner").replaceChildren(...n.owners.map((o) => el("option", { value: o, textContent: o })));
  $("net-info").textContent = n.owners.length
    ? `Registry ${n.registry} · University multisig ${n.universityMultisig}`
    : "No University owner key on this machine for this network: you can look, not act.";
  refreshButtons();
  loadProposals();
  loadProofs();
}

function refreshButtons() {
  const can = Boolean(owner());
  const n = $("issue-files").files.length;
  $("issue-check").disabled = !n;
  $("issue-propose").disabled = !can || !previewOk;
  $("revoke-propose").disabled = !can || !$("revoke-pdf").files.length;
  $("issue-count").textContent = n ? `${n} file${n > 1 ? "s" : ""} selected.` : "Choose the files, or drop them here.";
}

// Files dropped on a zone go into its file input, as if they had been chosen in the dialog.
function dropZone(zone, input) {
  zone.addEventListener("dragover", (e) => { e.preventDefault(); zone.classList.add("over"); });
  zone.addEventListener("dragleave", () => zone.classList.remove("over"));
  zone.addEventListener("drop", (e) => {
    e.preventDefault();
    zone.classList.remove("over");
    if (!e.dataTransfer.files.length) return;
    input.files = e.dataTransfer.files;
    input.dispatchEvent(new Event("change"));
  });
}

// ------------------------------------------------------------------ issue

function onModeChange() {
  const batch = mode() === "issueBatch";
  $("issue-files").multiple = batch;
  $("issue-label").textContent = batch ? "Diploma PDFs of the class" : "Diploma PDF";
  $("issue-files").value = "";
  previewOk = false;
  $("issue-out").replaceChildren();
  refreshButtons();
}

async function onCheck() {
  const box = $("issue-out");
  previewOk = false;
  refreshButtons();
  if (mode() === "issue" && $("issue-files").files.length !== 1) return message(box, "bad", "Select exactly one PDF.");
  message(box, "busy", "Hashing…");
  try {
    const r = await api("/api/preview", { files: await readFiles($("issue-files")) });
    previewOk = true;
    message(box, "ok", "Checked. Nothing has been sent yet.", hashTable(r.files, mode() === "issueBatch" ? r.root : null));
  } catch (e) {
    failure(box, e);
  }
  refreshButtons();
}

async function onPropose() {
  const box = $("issue-out");
  $("issue-propose").disabled = true;
  message(box, "busy", `Proposing as ${owner()}…${CONFIRM_NOTE()}`);
  try {
    const r = await api("/api/propose", { net: net(), as: owner(), action: mode(), files: await readFiles($("issue-files")) });
    message(box, "ok", `Proposal ${r.id} created by ${owner()}: ${r.description}`, "It waits for a second owner (list below).", hashTable(r.files, r.root));
    previewOk = false;
    loadProposals();
  } catch (e) {
    failure(box, e);
  }
  refreshButtons();
}

// ------------------------------------------------------------------ proposals

// Several reloads can overlap (after a proposal, after a change of owner): only the latest one may
// redraw the list, otherwise an older answer could wipe a file just selected. data-state tells when the
// list on screen is the latest one.
let proposalsLoad = 0;

async function loadProposals() {
  const box = $("proposals");
  const mine = ++proposalsLoad;
  box.dataset.state = "loading";
  try {
    const { proposals } = await api(`/api/proposals?net=${net()}`);
    if (mine !== proposalsLoad) return;
    box.dataset.state = "ready";
    if (!proposals.length) return box.replaceChildren(el("p", { className: "hint", textContent: "No proposal yet." }));
    const rows = proposals.map((p) => {
      if (p.error) return el("tr", {}, el("td", { textContent: p.id }), el("td", { colSpan: 3, textContent: p.error }));
      const status = p.executed ? el("span", { className: "pill done", textContent: "done" }) : el("span", { className: "pill wait", textContent: "waiting" });
      const cell = el("td", {}, el("div", { className: "mono", textContent: p.text }));
      if (!p.executed) cell.append(approveBox(p));
      return el("tr", {}, el("td", { textContent: p.id }), cell, el("td", { textContent: `${p.approvals} of 2 (${p.approvedBy.join(", ")})` }), el("td", {}, status));
    });
    box.replaceChildren(el("div", { className: "table-wrap" }, el("table", {},
      el("thead", {}, el("tr", {}, ...["#", "Call", "Approvals", "Status"].map((t) => el("th", { textContent: t })))),
      el("tbody", {}, ...rows))));
  } catch (e) {
    if (mine !== proposalsLoad) return;
    box.dataset.state = "ready";
    failure(box, e);
  }
}

// The result of an approval goes to #approve-out, under the table, so that reloading the list (which
// rebuilds every row) never hides it or wipes a file selection in progress.
function approveBox(p) {
  const batch = p.fn === "issueBatch";
  const input = el("input", { type: "file", accept: "application/pdf,.pdf", multiple: batch });
  const out = $("approve-out");
  const already = p.approvedBy.includes(owner());
  const btn = el("button", { type: "button", className: "small", textContent: "Check and approve", disabled: already || !owner() });
  btn.addEventListener("click", async () => {
    // The approver always checks what it signs: the PDFs of a class, or the PDF of one diploma.
    if (!input.files.length) return message(out, "bad", `Proposal ${p.id}: select ${batch ? "the PDFs of the class" : "the PDF"} first, so that the app can check it against the proposal.`);
    btn.disabled = true;
    message(out, "busy", `Approving proposal ${p.id} as ${owner()}…${CONFIRM_NOTE()}`);
    try {
      const r = await api("/api/approve", { net: net(), as: owner(), id: p.id, files: await readFiles(input) });
      const lines = [`Proposal ${p.id} approved by ${owner()}.`, ...r.log.filter((l) => l.startsWith("  checked")).map((l) => l.trim()), r.executed ? `Executed in block ${r.blockNumber} (gas ${r.gasUsed}).` : "Approved, not executed yet."];
      for (const ev of r.events) lines.push(describeEvent(ev));
      message(out, "ok", ...lines, ...(r.proofs ? [proofLinks(r.proofs)] : []));
      loadProofs();
      loadProposals();
    } catch (e) {
      failure(out, e);
      btn.disabled = false;
    }
  });
  const hint = already
    ? "You already approved it: another owner must approve."
    : batch ? "Select the same PDFs of the class:" : "Select the PDF: its fingerprint is checked against the proposal.";
  const box = el("div", { className: "approve-box" }, el("span", { className: "hint", textContent: already ? hint : `${hint} (or drop ${batch ? "them" : "it"} here)` }), already ? null : input, btn);
  if (!already) dropZone(box, input);
  return box;
}

function describeEvent(ev) {
  if (ev.name === "BatchIssued") return `Batch ${ev.batchId} issued: ${ev.size} diplomas, root ${ev.merkleRoot}.`;
  if (ev.name === "CertificateIssued") return `Diploma issued: ${ev.certHash}.`;
  if (ev.name === "CertificateRevoked") return `Diploma revoked (${ev.reason}): ${ev.certHash}.`;
  return ev.name;
}

// ------------------------------------------------------------------ revoke

async function onRevoke() {
  const box = $("revoke-out");
  $("revoke-propose").disabled = true;
  message(box, "busy", `Proposing as ${owner()}…${CONFIRM_NOTE()}`);
  try {
    let proof;
    if ($("revoke-proof").files.length) {
      try { proof = JSON.parse(await $("revoke-proof").files[0].text()); }
      catch { throw new Error("The proof file is not valid JSON."); }
    }
    const r = await api("/api/propose", { net: net(), as: owner(), action: "revoke", files: await readFiles($("revoke-pdf")), reason: $("revoke-reason").value, proof });
    message(box, "ok", `Proposal ${r.id} created by ${owner()}: ${r.description}`, "It waits for a second owner (list above).");
    loadProposals();
  } catch (e) {
    failure(box, e);
  }
  refreshButtons();
}

// ------------------------------------------------------------------ proofs

function proofLinks(batch) {
  return el("div", {}, el("p", { textContent: `Proofs of batch ${batch.batchId} (one per graduate, send it with the PDF):` }),
    el("ul", { className: "links" }, ...batch.files.map((f) => el("li", {}, el("a", { href: f.url, textContent: f.file, download: f.file })))));
}

async function loadProofs() {
  const box = $("proofs");
  try {
    const { batches } = await api(`/api/batches?net=${net()}`);
    box.replaceChildren(...(batches.length ? batches.map(proofLinks) : [el("p", { className: "hint", textContent: "No batch issued from this machine yet." })]));
  } catch (e) {
    failure(box, e);
  }
}

// ------------------------------------------------------------------ start

async function start() {
  try {
    NETWORKS = (await api("/api/networks")).networks;
  } catch (e) {
    return failure($("net-info"), e);
  }
  if (!NETWORKS.length) return message($("net-info"), "bad", "No deployment found in deployments/.");
  $("network").replaceChildren(...NETWORKS.map((n) => el("option", { value: n.name, textContent: `${n.name} (chainId ${n.chainId})` })));
  $("network").addEventListener("change", showNetwork);
  $("owner").addEventListener("change", () => { refreshButtons(); loadProposals(); });
  document.querySelectorAll('input[name="mode"]').forEach((r) => r.addEventListener("change", onModeChange));
  $("issue-files").addEventListener("change", () => { previewOk = false; $("issue-out").replaceChildren(); refreshButtons(); });
  dropZone($("issue-drop"), $("issue-files"));
  dropZone($("revoke-pdf-drop"), $("revoke-pdf"));
  dropZone($("revoke-proof-drop"), $("revoke-proof"));
  $("issue-check").addEventListener("click", onCheck);
  $("issue-propose").addEventListener("click", onPropose);
  $("revoke-pdf").addEventListener("change", refreshButtons);
  $("revoke-propose").addEventListener("click", onRevoke);
  $("refresh").addEventListener("click", loadProposals);
  $("refresh-proofs").addEventListener("click", loadProofs);
  showNetwork();
}

start();
