// Records the demo video (docs/demo/demo.mp4): drives the issuer and verifier apps in headless Chrome
// (DevTools protocol, Node 22 WebSocket, no package), with a caption per validation scenario, screenshots
// at each key step, and slides with real terminal outputs. It sends REAL transactions on the network.
//   node tools/demo/record.js . <outdir> --net <clique|pow|localhost> [--evidence]
// Needs the network running, npm run build:apps, npm run app:issuer and npm run app:verifier.
// CHROME=<path to chrome.exe or msedge.exe> if Chrome is not in its default Windows place.
// Then: node tools/demo/make-video.js <outdir> <video.mp4>
// Writes <outdir>/frames/*.jpg + frames.json (screencast), <outdir>/shots/*.png, <outdir>/log.txt.
// --evidence also copies the screenshots to <repo>/docs/screenshots/apps/<net>-*.png.
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const args = process.argv.slice(2);
const repo = path.resolve(args[0]);
const out = path.resolve(args[1]);
const NET = args[args.indexOf("--net") + 1];
const EVIDENCE = args.includes("--evidence");
const CHROME = process.env.CHROME || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const PORT = 9334;
const W = 1280, H = 800;
const LABEL = { clique: "Clique (Proof of Authority, chainId 43)", pow: "PoW (chainId 42)", localhost: "local Hardhat node (rehearsal)" }[NET];

for (const d of ["frames", "shots", "slides"]) fs.mkdirSync(path.join(out, d), { recursive: true });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "demo-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pdf = (n) => path.join(repo, "samples", "diplomas", `diploma-${String(n).padStart(2, "0")}.pdf`);
const LATE = path.join(repo, "samples", "late-graduate", "diploma-13.pdf");
const ALL = Array.from({ length: 12 }, (_, i) => pdf(i + 1));
const logFile = path.join(out, "log.txt");
const log = (...a) => { const l = a.join(" "); console.log(l); fs.appendFileSync(logFile, l + "\n"); };

// ------------------------------------------------------------------ DevTools protocol
let ws, seq = 0;
const pending = new Map();
const frames = []; // { file, t }
const waits = [];  // [start, end] in screencast time: shortened in the video
let lastT = 0;
function send(method, params = {}) {
  const id = ++seq;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}
async function evaluate(expr) {
  const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(`${expr.slice(0, 80)}: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
  return r.result.value;
}
async function waitFor(expr, what, ms = 240000) {
  const t = Date.now();
  while (Date.now() - t < ms) {
    if (await evaluate(expr).catch(() => null)) return;
    await sleep(300);
  }
  throw new Error(`timeout waiting for ${what}`);
}
const now = () => Date.now() / 1000;
async function slowWait(expr, what) { // a blockchain wait: shortened in the video
  const s = now();
  await waitFor(expr, what);
  waits.push([s, now()]);
}
async function setFiles(selector, files) {
  const { root } = await send("DOM.getDocument", { depth: -1 });
  const { nodeId } = await send("DOM.querySelector", { nodeId: root.nodeId, selector });
  if (!nodeId) throw new Error(`no node ${selector}`);
  await send("DOM.setFileInputFiles", { nodeId, files });
  await evaluate(`document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new Event("change"))`);
}
async function go(url) {
  await send("Page.navigate", { url });
  await waitFor(`document.readyState === "complete"`, "load", 30000);
}
const select = (id, value) => evaluate(`(() => { const s = document.getElementById("${id}"); s.value = "${value}"; s.dispatchEvent(new Event("change")); return s.value; })()`);
const click = (sel) => evaluate(`document.querySelector(${JSON.stringify(sel)}).click()`);
const text = (sel) => evaluate(`document.querySelector(${JSON.stringify(sel)})?.innerText || ""`);
const scroll = (sel) => evaluate(`document.querySelector(${JSON.stringify(sel)})?.scrollIntoView({ block: "center" })`);
async function shot(name) {
  const { data } = await send("Page.captureScreenshot", { format: "png" });
  const f = path.join(out, "shots", `${name}.png`);
  fs.writeFileSync(f, Buffer.from(data, "base64"));
  if (EVIDENCE) fs.copyFileSync(f, path.join(repo, "docs", "screenshots", "apps", `${NET}-${name}.png`));
}

// Caption bar at the bottom of the page (re-added after each navigation).
async function caption(title, sub = "") {
  await evaluate(`(() => {
    let c = document.getElementById("demo-caption");
    if (!c) { c = document.createElement("div"); c.id = "demo-caption"; document.body.append(c);
      c.style.cssText = "position:fixed;left:0;right:0;bottom:0;z-index:99999;background:rgba(17,24,39,.92);color:#fff;padding:12px 24px;font:600 20px system-ui,sans-serif;box-shadow:0 -2px 12px rgba(0,0,0,.3)"; }
    c.innerHTML = "";
    const t = document.createElement("div"); t.textContent = ${JSON.stringify(title)}; c.append(t);
    if (${JSON.stringify(sub)}) { const s = document.createElement("div"); s.textContent = ${JSON.stringify(sub)}; s.style.cssText = "font-weight:400;font-size:15px;opacity:.85;margin-top:2px"; c.append(s); }
  })()`);
  log(`[caption] ${title}${sub ? " | " + sub : ""}`);
}

// A slide: a title and real terminal output.
async function slide(name, title, subtitle, body, holdMs) {
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const html = `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#0f172a;color:#e5e7eb;font:16px system-ui,sans-serif">
  <div style="padding:36px 48px"><div style="font-size:30px;font-weight:700;color:#fff">${esc(title)}</div>
  <div style="font-size:17px;color:#93c5fd;margin:6px 0 20px">${esc(subtitle)}</div>
  <pre style="background:#020617;border:1px solid #334155;border-radius:8px;padding:18px;font:14px/1.45 Consolas,monospace;white-space:pre-wrap;color:#d1fae5;margin:0">${esc(body)}</pre></div></body>`;
  const f = path.join(out, "slides", `${name}.html`);
  fs.writeFileSync(f, html);
  await go("file:///" + f.replace(/\\/g, "/"));
  log(`[slide] ${title}`);
  await sleep(holdMs);
}

// ------------------------------------------------------------------ the demo
async function issuerPart() {
  await go("http://127.0.0.1:8091/");
  await waitFor(`document.getElementById("network").options.length > 0`, "networks");
  await select("network", NET);
  await waitFor(`document.getElementById("owner").options.length === 3`, "owners");
  await select("owner", "university-issuer");
  await caption("Issuer app (University) — runs on 127.0.0.1, keys stay on this machine", `Network: ${LABEL}. Every action needs 2 of the 3 University owners.`);
  await sleep(4000);

  // ---- Scenario 5, part 1: the class of 12 as one Merkle root
  await setFiles("#issue-files", ALL);
  await caption("Scenario 5 — issue a class of 12 diplomas as ONE Merkle root", "Check files: each PDF's SHA-256 and the root are computed locally; nothing is sent yet.");
  await click("#issue-check");
  await waitFor(`document.getElementById("issue-out").innerText.includes("Checked")`, "preview");
  await scroll("#issue-out");
  await sleep(4500);
  await shot("issuer-1-checked");
  await caption("Propose as university-issuer: 1 approval of 2", NET === "localhost" ? "" : "Waiting for 3 confirmations (shortened in the video).");
  await click("#issue-propose");
  await slowWait(`document.getElementById("issue-out").innerText.includes("Proposal")`, "proposal");
  log("propose:", (await text("#issue-out")).split("\n")[0]);
  await scroll("#proposals");
  await waitFor(`document.querySelector("#proposals .approve-box")`, "proposal list");
  await caption("Scenario 4 (part) — one approval alone issues nothing", "The proposer cannot approve its own proposal: a second owner must.");
  await sleep(4500);
  await shot("issuer-2-proposed");

  await select("owner", "university-2");
  await waitFor(`document.getElementById('proposals').dataset.state === 'ready' && document.querySelector('#proposals .approve-box input[type=file]')`, "approve box");
  await caption("Second owner (university-2) re-selects the 12 PDFs", "The server rebuilds the root and refuses if it differs from the proposal.");
  await setFiles("#proposals .approve-box input[type=file]", ALL);
  await scroll("#proposals");
  await sleep(3000);
  await click("#proposals .approve-box button");
  await slowWait(`/Proposal \\d+ approved/.test(document.getElementById("approve-out").innerText)`, "approval");
  const approved = await text("#approve-out .msg");
  log("approve:", approved.split("\n").filter(Boolean).slice(0, 4).join(" | "));
  const batchId = Number(/Batch (\d+) issued/.exec(approved)[1]);
  await scroll("#approve-out");
  await caption(`Batch ${batchId} issued: one transaction for 12 diplomas`, "One JSON proof per graduate, to send with the PDF.");
  await sleep(5000);
  await shot("issuer-3-batch-issued");

  // ---- Scenario 1, part 1: a late graduate issued individually
  await select("owner", "university-issuer");
  await evaluate(`(() => { const r = document.querySelector('input[name="mode"][value="issue"]'); r.checked = true; r.dispatchEvent(new Event("change")); })()`);
  await setFiles("#issue-files", [LATE]);
  await scroll("#issue-files");
  await caption("Scenario 1 — a late graduate (September session) issued individually", "issue(SHA-256 of diploma-13.pdf), again proposed by one owner and approved by another.");
  await click("#issue-check");
  await waitFor(`document.getElementById("issue-out").innerText.includes("Checked")`, "preview single");
  await sleep(2500);
  await click("#issue-propose");
  await slowWait(`document.getElementById("issue-out").innerText.includes("Proposal")`, "single proposal");
  await select("owner", "university-3");
  await waitFor(`document.getElementById('proposals').dataset.state === 'ready' && document.querySelector('#proposals .approve-box input[type=file]')`, "approve box single");
  await setFiles("#proposals .approve-box input[type=file]", [LATE]);
  await scroll("#proposals");
  await caption("university-3 approves: the server checks the PDF's hash first");
  await sleep(2500);
  await click("#proposals .approve-box button");
  await slowWait(`document.getElementById("approve-out").innerText.includes("Diploma issued")`, "single approval");
  log("single:", (await text("#approve-out .msg")).split("\n").filter(Boolean).join(" | "));
  await scroll("#approve-out");
  await sleep(3500);
  await shot("issuer-4-single-issued");
  return batchId;
}

async function revokePart(batchId) {
  const proof5 = path.join(repo, "samples", "proofs", NET, `batch-${batchId}`, "diploma-05.json");
  await select("owner", "university-issuer");
  await setFiles("#revoke-pdf", [pdf(5)]);
  await setFiles("#revoke-proof", [proof5]);
  await select("revoke-reason", "fraud");
  await scroll("#revoke-propose");
  await caption("Scenario 3 — revoke ONE diploma of the batch (diploma 05, reason: fraud)", "revokeFromBatch: only this diploma; the 11 others stay valid. Reasons are codes only.");
  await sleep(3500);
  await click("#revoke-propose");
  await slowWait(`document.getElementById("revoke-out").innerText.includes("Proposal")`, "revocation proposal");
  await select("owner", "university-2");
  await waitFor(`document.getElementById('proposals').dataset.state === 'ready' && document.querySelector('#proposals .approve-box input[type=file]')`, "approve box revoke");
  await setFiles("#proposals .approve-box input[type=file]", [pdf(5)]);
  await scroll("#proposals");
  await caption("university-2 approves the revocation");
  await sleep(2500);
  await click("#proposals .approve-box button");
  await slowWait(`document.getElementById("approve-out").innerText.includes("Diploma revoked")`, "revocation approval");
  log("revoke:", (await text("#approve-out .msg")).split("\n").filter(Boolean).join(" | "));
  await scroll("#approve-out");
  await sleep(3500);
  await shot("issuer-5-revoked");
}

async function verifierPart(batchId) {
  const P = (n) => path.join(repo, "samples", "proofs", NET, `batch-${batchId}`, `diploma-${String(n).padStart(2, "0")}.json`);
  const modified = path.join(out, "modified-diploma-03.pdf");
  const b = fs.readFileSync(pdf(3)); b[b.length - 20] ^= 1; fs.writeFileSync(modified, b);
  const tampered = path.join(out, "diploma-03-modified-proof.json");
  const p3 = JSON.parse(fs.readFileSync(P(3), "utf8")); p3.proof[1] = "0x" + "ab".repeat(32);
  fs.writeFileSync(tampered, JSON.stringify(p3, null, 2) + "\n");

  const cases = [
    ["1", "verifier-1-single-valid", "Scenario 1 — the late graduate's PDF, no proof (issued individually)", "Verified from the Verifier node, through its read-only RPC filter: no account, no fee.", LATE, null],
    ["5", "verifier-2-batch-valid", "Scenario 5 — a batch diploma with its Merkle proof", "verifyBatch: the root is read from the contract, never from the JSON file.", pdf(3), P(3)],
    ["2", "verifier-3-modified-pdf", "Scenario 2 — the same PDF with ONE byte changed", "Another SHA-256: it does not match the proof, so it is rejected.", modified, P(3)],
    ["6", "verifier-4-modified-proof", "Scenario 6 — a Merkle proof with one hash changed", "It no longer leads to the root stored on chain.", pdf(3), tampered],
    ["6", "verifier-5-other-proof", "Scenario 6 — the proof of ANOTHER student (diploma 04)", "The proof is for another hash: rejected before any call.", pdf(3), P(4)],
    ["3", "verifier-6-revoked", "Scenario 3 — the revoked diploma 05 with its proof", "Status Revoked, with the stored reason.", pdf(5), P(5)],
  ];
  for (const [, name, title, sub, pdfFile, proofFile] of cases) {
    await go("http://127.0.0.1:8090/");
    await waitFor(`document.getElementById("network").options.length > 0`, "networks");
    await select("network", NET);
    await caption(title, sub);
    await setFiles("#pdf", [pdfFile]);
    if (proofFile) await setFiles("#proof", [proofFile]);
    await sleep(2000);
    await evaluate(`document.getElementById("form").requestSubmit()`);
    await waitFor(`!document.getElementById("result").classList.contains("busy") && !document.getElementById("result").hidden`, "result", 30000);
    await scroll("#result");
    const r = await text("#result");
    log(`verify ${name}: ${r.split("\n")[0]}${r.includes("Reason") ? " | " + r.split("\n").find((l, i, a) => a[i - 1] === "Reason") : ""}`);
    await sleep(5000);
    await shot(name);
  }
}

async function slides() {
  const read = (f) => fs.readFileSync(path.join(repo, f), "utf8").replace(/\r\n/g, "\n").trim();
  const s4 = path.join(repo, "docs", "screenshots", "apps", `${NET}-scenario4-unauthorized.txt`);
  if (fs.existsSync(s4)) await slide("s4", "Scenario 4 — an unauthorized account cannot issue", `node scripts/check-unauthorized.js samples/late-graduate/diploma-13.pdf --network ${NET}  (eth_call, nothing sent)`, read(path.relative(repo, s4)), 11000);
  const s7 = path.join(repo, "docs", "screenshots", "apps", `${NET}-scenario7-restart.txt`);
  if (fs.existsSync(s7)) await slide("s7", "Scenario 7 — a stopped node finds the chain again after restart", "Live on this Clique network: the Verifier is stopped 30 s, the chain goes on, it catches up.", read(path.relative(repo, s7)), 11000);
  const s8 = [
    "Test c + d (experiments/resilience, run by M1): University alone vs Ministry + Verifier for 5 min, then reconnect.",
    "",
    "                                   PoW                          Clique",
    "Blocks on the University side      17                           2 (1761, 1762)",
    "Blocks on the other side           9 to 11                      1 (1761, the same block)",
    "Same head on all 3 after reconnect 29.1 s                       5.1 s",
    "Winning branch                     the University's (longer)    the University's (one more block)",
    "Blocks dropped (reorg)             Ministry side: drop=11       Verifier: drop=1, then drop=1 add=2",
    "Conflicting transaction conflictB  not on the final chain       not on the final chain",
    "snapshot.sh after                  OK, head 1040                OK, head 1767",
    "",
    "Reading: a split produces two branches; at reconnection the heavier/longer one wins and the",
    "other side's blocks are reorganized away. Clique has no finality: wait for confirmations.",
  ].join("\n");
  await slide("s8", "Scenario 8 — network partition, then reconnection", "Recorded results (experiments/resilience/README.md, tests c + d)", s8, 13000);
}

(async () => {
  fs.writeFileSync(logFile, `demo on ${NET}, ${new Date().toISOString()}\n`);
  const chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, `--window-size=${W},${H}`, "--no-first-run", "--hide-scrollbars", "about:blank"], { stdio: "ignore" });
  try {
    for (let i = 0; i < 40; i++) { try { await fetch(`http://127.0.0.1:${PORT}/json/version`); break; } catch { await sleep(250); } }
    const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: "PUT" })).json();
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r) => (ws.onopen = r));
    ws.onmessage = (m) => {
      const d = JSON.parse(m.data);
      if (d.method === "Page.screencastFrame") {
        const file = `frames/${String(frames.length).padStart(6, "0")}.jpg`;
        fs.writeFileSync(path.join(out, file), Buffer.from(d.params.data, "base64"));
        const t = d.params.metadata.timestamp || now();
        lastT = t;
        frames.push({ file, t });
        send("Page.screencastFrameAck", { sessionId: d.params.sessionId });
        return;
      }
      if (d.id && pending.has(d.id)) { const p = pending.get(d.id); pending.delete(d.id); d.error ? p.reject(new Error(d.error.message)) : p.resolve(d.result); }
    };
    await send("Page.enable"); await send("Runtime.enable"); await send("DOM.enable");
    await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
    await send("Page.startScreencast", { format: "jpeg", quality: 82, maxWidth: W, maxHeight: H, everyNthFrame: 1 });

    await slide("intro", "Diploma integrity on a private blockchain — demo", `Network: ${LABEL}`,
      ["Validation scenarios of the assignment (section 8):", "", "  1  A diploma issued by the University node is verified from the Verifier node",
        "  2  A modified PDF is rejected", "  3  A revoked diploma is identified as revoked", "  4  An unauthorized account cannot issue",
        "  5  A batch diploma is verified with its Merkle proof", "  6  A modified Merkle proof is rejected",
        "  7  A stopped node finds the chain data again after restart", "  8  Network partition, reconnection, reorganizations",
        "", "Fictitious diplomas only (FICTITIOUS - SPECIMEN). Only hashes and Merkle roots go on chain."].join("\n"), 9000);
    const batchId = await issuerPart();
    await revokePart(batchId);
    await verifierPart(batchId);
    await slides();
    await slide("end", "Done", "All 8 validation scenarios", [
      "Issuer app: class of 12 (one Merkle root), a late graduate, a revocation — each with 2 of 3 owners.",
      "Verifier app: VALID, REVOKED (reason), UNKNOWN / INVALID for a modified PDF, a modified proof,",
      "another student's proof — reading only through the RPC filter, no account, no gas.",
      "", "Code, tests and evidence: github.com/AchrefHemissi/diploma-blockchain"].join("\n"), 6000);
    await send("Page.stopScreencast");
  } finally {
    fs.writeFileSync(path.join(out, "frames.json"), JSON.stringify({ frames, waits, end: now() }, null, 1));
    try { ws && ws.close(); } catch {}
    chrome.kill();
    await sleep(500);
    fs.rmSync(profile, { recursive: true, force: true });
  }
})().catch((e) => { log("FAILED:", e.message); process.exitCode = 1; });
