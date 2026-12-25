// Records the demo video (docs/demo/demo.mp4). Headless Chrome, driven through the DevTools protocol
// (Node 22 WebSocket, no package), plays the issuer and verifier apps like a person: a visible pointer that
// glides to each button, real mouse clicks, files picked in an explorer panel and dragged onto the drop
// zones (real drops), smooth scrolling, highlights, and a caption per validation scenario. Each step waits
// for its French voice-over clip (tools/demo/voice.ps1), and the clip times are saved for make-video.js.
// It sends REAL transactions on the network: group B (samples/diplomas-b/), its late graduate
// (diploma-24) and the revocation of diploma-18.
//   node tools/demo/record.js . <outdir> --net <clique|pow|localhost> --voice <folder of WAV> [--evidence]
// Needs the network running, npm run build:apps, npm run app:issuer and npm run app:verifier.
// CHROME=<path to chrome.exe or msedge.exe> if Chrome is not in its default Windows place.
// --evidence: screenshots to docs/screenshots/apps/<net>-v2-*.png, tampered files to samples/tampered/.
// Then: node tools/demo/make-video.js <outdir> <video.mp4>
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const args = process.argv.slice(2);
const opt = (name) => args[args.indexOf(name) + 1];
const repo = path.resolve(args[0]);
const out = path.resolve(args[1]);
const NET = opt("--net");
const VOICE = path.resolve(opt("--voice"));
const EVIDENCE = args.includes("--evidence");
const CHROME = process.env.CHROME || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const PORT = 9334;
const W = 1280, H = 720, SCALE = 1.5; // 1920 x 1080 frames
const LABEL = { clique: "Clique (Proof of Authority, chainId 43)", pow: "PoW (chainId 42)", localhost: "local Hardhat node (rehearsal)" }[NET];

for (const d of ["frames", "shots", "slides", "tampered"]) fs.mkdirSync(path.join(out, d), { recursive: true });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "demo-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => Date.now() / 1000;
const S = (...p) => path.join(repo, "samples", ...p);
const B = (n) => S("diplomas-b", `diploma-${n}.pdf`);
const LATE_B = S("late-graduate", "diploma-24.pdf");
const CLASS_B = Array.from({ length: 10 }, (_, i) => B(14 + i));
const logFile = path.join(out, "log.txt");
const log = (...a) => { const l = a.join(" "); console.log(l); fs.appendFileSync(logFile, l + "\n"); };

// Duration of each voice clip (WAV, 24 kHz, 16 bit, mono: 48 000 bytes per second after the 44-byte header).
const voice = {};
for (const f of fs.readdirSync(VOICE).filter((f) => f.endsWith(".wav"))) voice[f.slice(0, -4)] = (fs.statSync(path.join(VOICE, f)).size - 44) / 48000;

// ------------------------------------------------------------------ DevTools protocol
let ws, seq = 0;
const pending = new Map();
const frames = []; // { file, t }
const waits = [];  // [start, end]: blockchain waits, shortened in the video
const marks = [];  // { key, t }: voice clip starts
const cur = { x: 960 / SCALE, y: 520 / SCALE };
function send(method, params = {}) {
  const id = ++seq;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}
async function evaluate(expr) {
  const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(`${expr.slice(0, 90)}: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
  return r.result.value;
}
async function waitFor(expr, what, ms = 240000) {
  const t = Date.now();
  while (Date.now() - t < ms) {
    if (await evaluate(expr).catch(() => null)) return;
    await sleep(250);
  }
  throw new Error(`timeout waiting for ${what}`);
}
async function slowWait(expr, what) {
  const s = now();
  await waitFor(expr, what);
  waits.push([s, now()]);
}
const J = JSON.stringify;

// ------------------------------------------------------------------ the overlay (pointer, caption, explorer)
// Installed in every page before its own scripts. Drawn on top of the app, never clickable.
const OVERLAY = String.raw`(() => {
  if (window.__demo) return;
  const css = '#demo-layer{position:fixed;inset:0;pointer-events:none;z-index:2147483647;font-family:"Segoe UI",system-ui,sans-serif}'
   + '#demo-cursor{position:absolute;left:0;top:0;width:26px;height:26px;transform-origin:2px 2px;transition:transform .08s;filter:drop-shadow(0 2px 3px rgba(0,0,0,.35))}'
   + '.demo-ripple{position:absolute;width:44px;height:44px;margin:-22px 0 0 -22px;border-radius:50%;border:3px solid rgba(37,99,235,.9);animation:demo-r .55s ease-out forwards}'
   + '@keyframes demo-r{from{transform:scale(.3);opacity:1}to{transform:scale(1.5);opacity:0}}'
   + '#demo-caption{position:absolute;left:0;right:0;bottom:0;background:rgba(15,23,42,.9);color:#fff;padding:10px 22px;font-weight:600;font-size:17px}'
   + '#demo-caption div+div{font-weight:400;font-size:13px;opacity:.85;margin-top:2px}'
   + '.demo-hl{position:absolute;border:3px solid #f59e0b;border-radius:10px;box-shadow:0 0 0 4px rgba(245,158,11,.25);animation:demo-h 2.4s ease-out forwards}'
   + '@keyframes demo-h{0%{opacity:0}12%{opacity:1}80%{opacity:1}100%{opacity:0}}'
   + '#demo-explorer{position:absolute;left:18px;top:70px;width:330px;background:#fff;color:#1f2937;border-radius:10px;box-shadow:0 18px 50px rgba(0,0,0,.35);overflow:hidden;font-size:13px;transition:opacity .25s,transform .25s}'
   + '#demo-explorer .bar{background:#f3f4f6;padding:8px 12px;border-bottom:1px solid #e5e7eb;display:flex;gap:8px;align-items:center}'
   + '#demo-explorer .dots span{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:4px}'
   + '#demo-explorer .path{color:#374151;font-weight:600}'
   + '#demo-explorer .row{display:flex;align-items:center;gap:10px;padding:5px 12px;border-bottom:1px solid #f3f4f6}'
   + '#demo-explorer .row.sel{background:#dbeafe}'
   + '#demo-explorer .ico{width:22px;height:26px;border-radius:3px;color:#fff;font-size:8px;font-weight:700;display:flex;align-items:flex-end;justify-content:center;padding-bottom:3px;flex:none}'
   + '#demo-explorer .name{flex:1}#demo-explorer .size{color:#6b7280;font-size:12px}'
   + '#demo-ghost{position:absolute;background:#2563eb;color:#fff;border-radius:6px;padding:5px 10px;font-size:12px;font-weight:600;box-shadow:0 6px 16px rgba(0,0,0,.3);white-space:nowrap}'
   + '#demo-key{position:absolute;background:#111827;color:#fff;border-radius:5px;padding:2px 7px;font-size:12px;font-weight:700}';
  let layer, cursor, x = 0, y = 0, ghost = null;
  function ensure() {
    if (layer && document.body.contains(layer)) return;
    const st = document.createElement('style'); st.textContent = css; document.head.append(st);
    layer = document.createElement('div'); layer.id = 'demo-layer'; document.body.append(layer);
    cursor = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    cursor.id = 'demo-cursor'; cursor.setAttribute('viewBox', '0 0 24 24');
    cursor.innerHTML = '<path d="M3 2 L3 19 L7.5 14.8 L10.6 21.5 L13.4 20.3 L10.4 13.7 L16.5 13.6 Z" fill="#fff" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/>';
    layer.append(cursor); place();
  }
  function place() { cursor.style.left = x + 'px'; cursor.style.top = y + 'px'; if (ghost) { ghost.style.left = (x + 18) + 'px'; ghost.style.top = (y + 16) + 'px'; } }
  const ease = (t) => t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  window.__demo = {
    at(nx, ny) { ensure(); x = nx; y = ny; place(); },
    move(nx, ny, ms) {
      ensure();
      const x0 = x, y0 = y, dx = nx - x0, dy = ny - y0;
      const bend = Math.min(60, Math.hypot(dx, dy) / 6) * (dx > 0 ? -1 : 1); // a slight curve, as a hand does
      const t0 = performance.now();
      return new Promise((res) => {
        const step = (t) => {
          const k = Math.min(1, (t - t0) / ms), e = ease(k), b = Math.sin(Math.PI * e) * bend;
          x = x0 + dx * e + (-dy / (Math.hypot(dx, dy) || 1)) * b; y = y0 + dy * e + (dx / (Math.hypot(dx, dy) || 1)) * b; place();
          k < 1 ? requestAnimationFrame(step) : res();
        };
        requestAnimationFrame(step);
      });
    },
    press(down) { ensure(); cursor.style.transform = down ? 'scale(.85)' : ''; },
    ripple() { ensure(); const r = document.createElement('div'); r.className = 'demo-ripple'; r.style.left = x + 'px'; r.style.top = y + 'px'; layer.append(r); setTimeout(() => r.remove(), 700); },
    caption(t, s) {
      ensure(); let c = document.getElementById('demo-caption');
      if (!t) { if (c) c.remove(); return; }
      if (!c) { c = document.createElement('div'); c.id = 'demo-caption'; layer.append(c); }
      c.innerHTML = ''; const a = document.createElement('div'); a.textContent = t; c.append(a);
      if (s) { const b = document.createElement('div'); b.textContent = s; c.append(b); }
    },
    highlight(sel) {
      ensure(); const el = document.querySelector(sel); if (!el) return;
      const r = el.getBoundingClientRect(); const h = document.createElement('div'); h.className = 'demo-hl';
      Object.assign(h.style, { left: (r.left - 6) + 'px', top: (r.top - 6) + 'px', width: (r.width + 12) + 'px', height: (r.height + 12) + 'px' });
      layer.append(h); setTimeout(() => h.remove(), 2500);
    },
    explorer(title, rows) {
      ensure(); this.closeExplorer(true);
      const e = document.createElement('div'); e.id = 'demo-explorer'; e.style.opacity = '0'; e.style.transform = 'translateY(8px)';
      e.innerHTML = '<div class="bar"><span class="dots"><span style="background:#ef4444"></span><span style="background:#f59e0b"></span><span style="background:#22c55e"></span></span><span class="path"></span></div>';
      e.querySelector('.path').textContent = title;
      for (const r of rows) {
        const row = document.createElement('div'); row.className = 'row';
        const pdf = r.name.toLowerCase().endsWith('.pdf');
        row.innerHTML = '<span class="ico"></span><span class="name"></span><span class="size"></span>';
        row.querySelector('.ico').textContent = pdf ? 'PDF' : 'JSON'; row.querySelector('.ico').style.background = pdf ? '#dc2626' : '#2563eb';
        row.querySelector('.name').textContent = r.name; row.querySelector('.size').textContent = r.size;
        e.append(row);
      }
      layer.append(e); requestAnimationFrame(() => { e.style.opacity = '1'; e.style.transform = 'none'; });
    },
    rowCenter(i) { const r = document.querySelectorAll('#demo-explorer .row')[i].getBoundingClientRect(); return { x: r.left + 60, y: r.top + r.height / 2 }; },
    select(a, b) { document.querySelectorAll('#demo-explorer .row').forEach((r, i) => r.classList.toggle('sel', i >= a && i <= b)); },
    key(text) { ensure(); let k = document.getElementById('demo-key'); if (!text) { if (k) k.remove(); return; } if (!k) { k = document.createElement('div'); k.id = 'demo-key'; layer.append(k); } k.textContent = text; k.style.left = (x + 30) + 'px'; k.style.top = (y - 36) + 'px'; },
    ghost(text) { ensure(); if (ghost) { ghost.remove(); ghost = null; } if (text) { ghost = document.createElement('div'); ghost.id = 'demo-ghost'; ghost.textContent = text; layer.append(ghost); place(); } },
    closeExplorer(now) { const e = document.getElementById('demo-explorer'); if (!e) return; if (now) return e.remove(); e.style.opacity = '0'; setTimeout(() => e.remove(), 260); },
  };
  if (document.body) window.__demo.at(0, 0); else document.addEventListener('DOMContentLoaded', () => window.__demo.at(0, 0));
})()`;

let captionNow = null;
async function go(url) {
  await send("Page.navigate", { url });
  await waitFor(`document.readyState === "complete" && !!window.__demo`, "load", 30000);
  await evaluate(`__demo.at(${cur.x}, ${cur.y})`);
  if (captionNow) await evaluate(`__demo.caption(${J(captionNow[0])}, ${J(captionNow[1])})`);
}
async function caption(title, sub = "") {
  captionNow = title ? [title, sub] : null;
  await evaluate(`__demo.caption(${J(title)}, ${J(sub)})`);
  log(`[caption] ${title}${sub ? " | " + sub : ""}`);
}
/** Start a voice clip; returns a promise that ends when the clip has been spoken. */
function narrate(key) {
  if (!(key in voice)) throw new Error(`no voice clip ${key}`);
  marks.push({ key, t: now() });
  log(`[voice] ${key} (${voice[key].toFixed(1)} s)`);
  return sleep(voice[key] * 1000 + 350);
}

// ------------------------------------------------------------------ human-like actions
async function moveTo(x, y, ms) {
  const d = Math.hypot(x - cur.x, y - cur.y);
  await evaluate(`__demo.move(${x}, ${y}, ${ms || Math.max(300, Math.min(850, d * 1.1))})`);
  cur.x = x; cur.y = y;
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }); // real hover
}
async function clickAt(x, y) {
  await moveTo(x, y);
  await sleep(110);
  await evaluate(`__demo.press(true)`);
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await evaluate(`__demo.ripple()`);
  await sleep(80);
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
  await evaluate(`__demo.press(false)`);
  await sleep(160);
}
async function center(sel) {
  const r = await evaluate(`(() => { const e = document.querySelector(${J(sel)}); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, top: b.top, bottom: b.bottom }; })()`);
  if (!r) throw new Error(`no element ${sel}`);
  return r;
}
async function scrollTo(sel, block = "center") {
  await evaluate(`document.querySelector(${J(sel)}).scrollIntoView({ behavior: "smooth", block: ${J(block)} })`);
  await sleep(750);
}
async function click(sel) {
  const r = await center(sel);
  if (r.top < 40 || r.bottom > H - 70) { await scrollTo(sel); return click(sel); }
  await clickAt(r.x, r.y);
}
// A <select>: headless Chrome does not draw the browser's own dropdown, and a real click would open it
// invisibly. So the pointer goes there and shows the click, and the value is set as the dropdown would.
async function choose(id, value) {
  const r = await center(`#${id}`);
  if (r.top < 40 || r.bottom > H - 70) await scrollTo(`#${id}`);
  const c = await center(`#${id}`);
  await moveTo(c.x, c.y);
  await sleep(140);
  await evaluate(`__demo.press(true); __demo.ripple()`);
  await sleep(160);
  await evaluate(`(() => { __demo.press(false); const s = document.getElementById(${J(id)}); s.value = ${J(value)}; s.dispatchEvent(new Event("change")); })()`);
  await sleep(550);
}
const highlight = (sel) => evaluate(`__demo.highlight(${J(sel)})`);
const kb = (n) => `${(n / 1024).toFixed(1)} KB`;

/** Pick files in the explorer panel (click, then Shift+click for a range) and drop them on `target`. */
async function dragFiles(folder, label, pick, target) {
  const all = fs.readdirSync(folder).filter((f) => /\.(pdf|json)$/i.test(f) && f !== "tree.json").sort();
  const first = all.indexOf(pick[0]), last = all.indexOf(pick[pick.length - 1]);
  if (first < 0 || last < 0) throw new Error(`${pick} not in ${folder}`);
  await scrollTo(target);
  await evaluate(`__demo.explorer(${J(label)}, ${J(all.map((f) => ({ name: f, size: kb(fs.statSync(path.join(folder, f)).size) })))})`);
  await sleep(300);
  let p = await evaluate(`__demo.rowCenter(${first})`);
  await clickAt(p.x, p.y);
  await evaluate(`__demo.select(${first}, ${first})`);
  if (last !== first) {
    p = await evaluate(`__demo.rowCenter(${last})`);
    await moveTo(p.x, p.y);
    await evaluate(`__demo.key("Shift")`);
    await sleep(180);
    await clickAt(p.x, p.y);
    await evaluate(`__demo.select(${first}, ${last})`);
    await sleep(200);
    await evaluate(`__demo.key("")`);
  }
  await sleep(180);
  await evaluate(`__demo.press(true)`);
  await evaluate(`__demo.ghost(${J(pick.length > 1 ? `${pick.length} files` : pick[0])})`);
  const t = await center(target);
  const data = { items: [], files: pick.map((f) => path.join(folder, f)), dragOperationsMask: 1 };
  await moveTo(t.x, t.y, 800);
  await send("Input.dispatchDragEvent", { type: "dragEnter", x: t.x, y: t.y, data });
  await send("Input.dispatchDragEvent", { type: "dragOver", x: t.x, y: t.y, data });
  await sleep(250);
  await send("Input.dispatchDragEvent", { type: "drop", x: t.x, y: t.y, data });
  await evaluate(`__demo.ghost(""); __demo.press(false); __demo.closeExplorer()`);
  await sleep(320);
}

async function shot(name) {
  const { data } = await send("Page.captureScreenshot", { format: "png" });
  const f = path.join(out, "shots", `${name}.png`);
  fs.writeFileSync(f, Buffer.from(data, "base64"));
  if (EVIDENCE) fs.copyFileSync(f, path.join(repo, "docs", "screenshots", "apps", `${NET}-v2-${name}.png`));
}

async function slide(name, title, subtitle, body, key) {
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const html = `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#0f172a;color:#e5e7eb;font:15px 'Segoe UI',system-ui,sans-serif">
  <div style="padding:30px 44px"><div style="font-size:28px;font-weight:700;color:#fff">${esc(title)}</div>
  <div style="font-size:15px;color:#93c5fd;margin:6px 0 16px">${esc(subtitle)}</div>
  <pre style="background:#020617;border:1px solid #334155;border-radius:8px;padding:16px;font:12.5px/1.45 Consolas,monospace;white-space:pre-wrap;color:#d1fae5;margin:0">${esc(body)}</pre></div></body>`;
  const f = path.join(out, "slides", `${name}.html`);
  fs.writeFileSync(f, html);
  captionNow = null;
  await go("file:///" + f.replace(/\\/g, "/"));
  await moveTo(W - 60, H - 60, 600);
  log(`[slide] ${title}`);
  await narrate(key);
  await sleep(600);
}

// ------------------------------------------------------------------ the demo
async function issuer() {
  await go("http://127.0.0.1:8091/");
  await waitFor(`document.getElementById("network").options.length > 0`, "networks");
  await caption("Issuer app (University) — runs on 127.0.0.1, keys stay on this machine", `Network: ${LABEL}. Every action needs 2 of the 3 University owners.`);
  const v1 = narrate("issuer_open");
  await moveTo(640, 140, 900);
  await choose("network", NET);
  await waitFor(`document.getElementById("owner").options.length === 3`, "owners");
  await v1;
  const v2 = narrate("issuer_owner");
  await choose("owner", "university-issuer");
  await highlight("#owner");
  await v2;

  // Scenario 5, part 1: the class of group B as one Merkle root
  await caption("Scenario 5 — a class of 10 diplomas (group B) issued as ONE Merkle root", "The files are picked in the explorer and dropped on the app.");
  const v3 = narrate("drag_class");
  await dragFiles(S("diplomas-b"), "samples › diplomas-b", CLASS_B.map((f) => path.basename(f)), "#issue-drop");
  await highlight("#issue-count");
  await v3;
  const v4 = narrate("check");
  await click("#issue-check");
  await waitFor(`document.getElementById("issue-out").innerText.includes("Checked")`, "preview");
  await scrollTo("#issue-out p.mono");
  await highlight("#issue-out p.mono");
  await v4;
  await shot("issuer-1-checked");
  await caption("Propose as university-issuer: 1 approval of 2", NET === "localhost" ? "" : "Waiting for 3 confirmations (shortened in the video).");
  await narrate("propose");
  await click("#issue-propose");
  await slowWait(`document.getElementById("issue-out").innerText.includes("Proposal")`, "proposal");
  log("propose:", (await evaluate(`document.getElementById("issue-out").innerText`)).split("\n")[0]);
  await waitFor(`document.getElementById("proposals").dataset.state === "ready" && document.querySelector("#proposals .approve-box")`, "proposal list");
  await scrollTo("#proposals .approve-box");
  await caption("Scenario 4 (part) — one approval alone issues nothing", "The proposer cannot approve its own proposal: a second owner must.");
  const v5 = narrate("one_approval");
  await highlight("#proposals .approve-box");
  await v5;
  await shot("issuer-2-proposed");

  await caption("Second owner: university-2 drops the same 10 PDFs", "The server rebuilds the root and refuses if it differs from the proposal.");
  const v6 = narrate("switch_owner");
  await choose("owner", "university-2");
  await waitFor(`document.getElementById("proposals").dataset.state === "ready" && document.querySelector('#proposals .approve-box input[type=file]')`, "approve box");
  await dragFiles(S("diplomas-b"), "samples › diplomas-b", CLASS_B.map((f) => path.basename(f)), "#proposals .approve-box");
  await v6;
  await click("#proposals .approve-box button");
  await slowWait(`/Proposal \\d+ approved/.test(document.getElementById("approve-out").innerText)`, "approval");
  const approved = await evaluate(`document.querySelector("#approve-out .msg").innerText`);
  log("approve:", approved.split("\n").filter(Boolean).slice(0, 4).join(" | "));
  const batchId = Number(/Batch (\d+) issued/.exec(approved)[1]);
  await scrollTo("#approve-out");
  await caption(`Batch ${batchId} issued: one transaction for the whole class`, "One JSON proof per graduate, to send with the PDF.");
  const v7 = narrate("batch_issued");
  await highlight("#approve-out .msg");
  await v7;
  await shot("issuer-3-batch-issued");

  // Scenario 1, part 1: the late graduate of group B, issued individually
  await choose("owner", "university-issuer");
  await caption("Scenario 1 — a late graduate (September session) issued individually");
  const v8 = narrate("late_intro");
  await click('input[name="mode"][value="issue"]');
  await dragFiles(S("late-graduate"), "samples › late-graduate", ["diploma-24.pdf"], "#issue-drop");
  await v8;
  await click("#issue-check");
  await waitFor(`document.getElementById("issue-out").innerText.includes("Checked")`, "preview single");
  await sleep(900);
  await click("#issue-propose");
  await slowWait(`document.getElementById("issue-out").innerText.includes("Proposal")`, "single proposal");
  await caption("university-3 approves: the server checks the PDF's fingerprint first");
  const v9 = narrate("late_approve");
  await choose("owner", "university-3");
  await waitFor(`document.getElementById("proposals").dataset.state === "ready" && document.querySelector('#proposals .approve-box input[type=file]')`, "approve box single");
  await dragFiles(S("late-graduate"), "samples › late-graduate", ["diploma-24.pdf"], "#proposals .approve-box");
  await v9;
  await click("#proposals .approve-box button");
  await slowWait(`document.getElementById("approve-out").innerText.includes("Diploma issued")`, "single approval");
  log("single:", (await evaluate(`document.querySelector("#approve-out .msg").innerText`)).split("\n").filter(Boolean).join(" | "));
  await scrollTo("#approve-out");
  const v10 = narrate("late_done");
  await highlight("#approve-out .msg");
  await v10;
  await shot("issuer-4-single-issued");
  return batchId;
}

async function revoke(batchId) {
  const proofs = S("proofs", NET, `batch-${batchId}`);
  await choose("owner", "university-issuer");
  await scrollTo("#h-revoke", "start");
  await caption("Scenario 3 — revoke ONE diploma of the class (diploma 18, reason: fraud)", "revokeFromBatch: only this diploma; the 9 others stay valid. Reasons are codes only.");
  const v1 = narrate("revoke_intro");
  await dragFiles(S("diplomas-b"), "samples › diplomas-b", ["diploma-18.pdf"], "#revoke-pdf-drop");
  await dragFiles(proofs, `samples › proofs › ${NET} › batch-${batchId}`, ["diploma-18.json"], "#revoke-proof-drop");
  await choose("revoke-reason", "fraud");
  await v1;
  await click("#revoke-propose");
  await slowWait(`document.getElementById("revoke-out").innerText.includes("Proposal")`, "revocation proposal");
  await caption("university-2 approves the revocation");
  const v2 = narrate("revoke_approve");
  await choose("owner", "university-2");
  await waitFor(`document.getElementById("proposals").dataset.state === "ready" && document.querySelector('#proposals .approve-box input[type=file]')`, "approve box revoke");
  await dragFiles(S("diplomas-b"), "samples › diplomas-b", ["diploma-18.pdf"], "#proposals .approve-box");
  await v2;
  await click("#proposals .approve-box button");
  await slowWait(`document.getElementById("approve-out").innerText.includes("Diploma revoked")`, "revocation approval");
  log("revoke:", (await evaluate(`document.querySelector("#approve-out .msg").innerText`)).split("\n").filter(Boolean).join(" | "));
  await scrollTo("#approve-out");
  const v3 = narrate("revoke_done");
  await highlight("#approve-out .msg");
  await v3;
  await shot("issuer-5-revoked");
}

async function verifier(batchId) {
  const proofs = S("proofs", NET, `batch-${batchId}`);
  // the tampered files of scenarios 2 and 6, made from the real ones
  const tdir = EVIDENCE ? S("tampered") : path.join(out, "tampered");
  const modPdf = path.join(tdir, "modified-diploma-16.pdf");
  const b = fs.readFileSync(B(16)); b[b.length - 20] ^= 1; fs.writeFileSync(modPdf, b);
  const modProof = path.join(tdir, `diploma-16-modified-proof-${NET}.json`);
  const p16 = JSON.parse(fs.readFileSync(path.join(proofs, "diploma-16.json"), "utf8")); p16.proof[1] = "0x" + "ab".repeat(32);
  fs.writeFileSync(modProof, JSON.stringify(p16, null, 2) + "\n");

  await go("http://127.0.0.1:8090/");
  await waitFor(`document.getElementById("network").options.length > 0`, "networks");
  await caption("Verifier app (recruiter) — no account, no fee; reads only through the RPC filter of the Verifier node");
  const v0 = narrate("verifier_open");
  await moveTo(640, 200, 800);
  await choose("network", NET);
  await highlight("#footer");
  await v0;

  const cases = [
    ["v1", "verifier-1-single-valid", "Scenario 1 — the late graduate's PDF, no proof (issued individually)", [S("late-graduate"), "samples › late-graduate", "diploma-24.pdf"], null],
    ["v5", "verifier-2-batch-valid", "Scenario 5 — a diploma of the class, with its Merkle proof", [S("diplomas-b"), "samples › diplomas-b", "diploma-16.pdf"], [proofs, `samples › proofs › ${NET} › batch-${batchId}`, "diploma-16.json"]],
    ["v2", "verifier-3-modified-pdf", "Scenario 2 — the same PDF with ONE byte changed", [tdir, "samples › tampered", "modified-diploma-16.pdf"], [proofs, `samples › proofs › ${NET} › batch-${batchId}`, "diploma-16.json"]],
    ["v6a", "verifier-4-modified-proof", "Scenario 6 — a Merkle proof with one hash changed", [S("diplomas-b"), "samples › diplomas-b", "diploma-16.pdf"], [tdir, "samples › tampered", path.basename(modProof)]],
    ["v6b", "verifier-5-other-proof", "Scenario 6 — the proof of ANOTHER student (diploma 17)", [S("diplomas-b"), "samples › diplomas-b", "diploma-16.pdf"], [proofs, `samples › proofs › ${NET} › batch-${batchId}`, "diploma-17.json"]],
    ["v3", "verifier-6-revoked", "Scenario 3 — the revoked diploma 18, with its proof", [S("diplomas-b"), "samples › diplomas-b", "diploma-18.pdf"], [proofs, `samples › proofs › ${NET} › batch-${batchId}`, "diploma-18.json"]],
  ];
  // Each case: the scenario is described while the files are dropped, the verdict once the result shows.
  // A new file replaces the previous one, so Clear is only needed to remove a proof.
  for (const [key, name, title, pdfPick, proofPick] of cases) {
    await caption(title);
    const intro = narrate(key);
    if (!proofPick && (await evaluate(`!!document.getElementById("proof").files.length`))) await click("#clear");
    await dragFiles(pdfPick[0], pdfPick[1], [pdfPick[2]], "#pdf-drop");
    if (proofPick) await dragFiles(proofPick[0], proofPick[1], [proofPick[2]], "#proof-drop");
    await intro;
    await click("#go");
    await waitFor(`!document.getElementById("result").classList.contains("busy") && !document.getElementById("result").hidden`, "result", 30000);
    await scrollTo("#result");
    const r = await evaluate(`document.getElementById("result").innerText`);
    log(`verify ${name}: ${r.split("\n")[0]}${r.includes("Reason") ? " | " + r.split("\n").find((l, i, a) => a[i - 1] === "Reason") : ""}`);
    const verdict = narrate(`${key}_r`);
    await highlight("#result h2");
    await verdict;
    await shot(name);
    await scrollTo("#form", "start");
  }
}

async function slides() {
  const read = (f) => fs.readFileSync(path.join(repo, "docs", "screenshots", "apps", f), "utf8").replace(/\r\n/g, "\n").trim();
  const s4 = `${NET}-scenario4-unauthorized.txt`, s7 = `${NET}-scenario7-restart.txt`;
  const has = (f) => fs.existsSync(path.join(repo, "docs", "screenshots", "apps", f));
  await slide("s4", "Scenario 4 — an unauthorized account cannot issue", `node scripts/check-unauthorized.js … --network ${NET}  (eth_call, nothing sent)`, has(s4) ? read(s4) : "(run on the real network only)", "s4");
  await slide("s7", "Scenario 7 — a stopped node finds the chain again after restart", "The Verifier is stopped, the chain goes on, it catches up.", has(s7) ? read(s7) : "(run on the real network only)", "s7");
  await slide("s8", "Scenario 8 — network partition, then reconnection", "Recorded results (experiments/resilience/README.md, tests c + d)", [
    "University alone vs Ministry + Verifier for 5 minutes, then reconnection.", "",
    "                                   PoW                          Clique",
    "Blocks on the University side      17                           2 (1761, 1762)",
    "Blocks on the other side           9 to 11                      1 (1761, the same block)",
    "Same head on all 3 after reconnect 29.1 s                       5.1 s",
    "Winning branch                     the University's (longer)    the University's (one more block)",
    "Blocks dropped (reorg)             Ministry side: drop=11       Verifier: drop=1, then drop=1 add=2",
    "Conflicting transaction conflictB  not on the final chain       not on the final chain",
    "snapshot.sh after                  OK, head 1040                OK, head 1767", "",
    "A split makes two branches; at reconnection the longer one wins and the other side's blocks",
    "are reorganized away. Clique has no finality: wait for a few confirmations."].join("\n"), "s8");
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
        frames.push({ file, t: d.params.metadata.timestamp || now() });
        send("Page.screencastFrameAck", { sessionId: d.params.sessionId });
        return;
      }
      if (d.id && pending.has(d.id)) { const p = pending.get(d.id); pending.delete(d.id); d.error ? p.reject(new Error(d.error.message)) : p.resolve(d.result); }
    };
    await send("Page.enable"); await send("Runtime.enable"); await send("DOM.enable");
    await send("Page.addScriptToEvaluateOnNewDocument", { source: OVERLAY });
    await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: SCALE, mobile: false });
    await send("Page.startScreencast", { format: "jpeg", quality: 85, maxWidth: W * SCALE, maxHeight: H * SCALE, everyNthFrame: 1 });

    await slide("intro", "Diploma integrity on a private blockchain — demo", `Network: ${LABEL}`, [
      "Validation scenarios of the assignment (section 8):", "",
      "  1  A diploma issued by the University node is verified from the Verifier node",
      "  2  A modified PDF is rejected", "  3  A revoked diploma is identified as revoked",
      "  4  An unauthorized account cannot issue", "  5  A batch diploma is verified with its Merkle proof",
      "  6  A modified Merkle proof is rejected", "  7  A stopped node finds the chain data again after restart",
      "  8  Network partition, reconnection, reorganizations", "",
      "Fictitious diplomas only (FICTITIOUS - SPECIMEN). Only hashes and Merkle roots go on chain."].join("\n"), "intro");
    const batchId = await issuer();
    await revoke(batchId);
    await verifier(batchId);
    await slides();
    await slide("end", "Done — all 8 validation scenarios", "github.com/AchrefHemissi/diploma-blockchain", [
      "Issuer app: a class (one Merkle root), a late graduate and a revocation, each with 2 of 3 owners.",
      "Verifier app: VALID, REVOKED (reason), UNKNOWN / INVALID for a modified PDF, a modified proof and",
      "another student's proof, reading only through the RPC filter: no account, no gas.",
      "", "Code, tests and evidence are in the Git repository."].join("\n"), "end");
    await send("Page.stopScreencast");
  } finally {
    fs.writeFileSync(path.join(out, "frames.json"), JSON.stringify({ frames, waits, marks, voice: VOICE, end: now() }, null, 1));
    try { ws && ws.close(); } catch {}
    chrome.kill();
    await sleep(800);
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {}
  }
})().catch((e) => { log("FAILED:", e.message); process.exitCode = 1; });
