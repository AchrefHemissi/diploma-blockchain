// Summary of the gas measurements, version 3 (README section 10.2).
// Usage: node experiments/gas/summarize.js
// Reads results/gas-hardhat.csv (10 runs per case, direct and through the multisig) and results/gas-clique.csv (short check),
// and results/v2/summary.json (the version 2 results, kept as they were).
// Writes results/summary.json, results/summary.md and two SVG charts in charts/.
// Statistics: mean and sample standard deviation across the 10 runs. Nothing is estimated: every number comes from gasUsed.
const fs = require("fs");
const path = require("path");
const RES = path.join(__dirname, "results"), OUT = path.join(__dirname, "charts");
const SIZES = [1, 10, 50, 100];

function readCsv(f) {
  const p = path.join(RES, f);
  if (!fs.existsSync(p)) return [];
  const [head, ...lines] = fs.readFileSync(p, "utf8").trim().split("\n");
  const cols = head.split(",");
  return lines.filter(Boolean).map((l) => { const v = l.split(","); const o = {}; cols.forEach((c, i) => (o[c] = v[i] ?? "")); o.N = +o.N; o.run = +o.run; o.index = +o.index; o.gasUsed = +o.gasUsed; return o; });
}
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const sd = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const stat = (a) => ({ mean: mean(a), sd: sd(a), n: a.length, min: Math.min(...a), max: Math.max(...a) });
const fmt = (x, d = 0) => x.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const sgn = (x, d = 0) => (x >= 0 ? "+" : "") + fmt(x, d);

const h = readCsv("gas-hardhat.csv"), c = readCsv("gas-clique.csv");
if (!h.length) { console.error("results/gas-hardhat.csv is missing: run measure.js first"); process.exit(1); }
const MODES = ["direct", "multisig"];
const STEPS = { direct: ["tx"], multisig: ["propose", "approve"] };

// ---- completeness check
const problems = [];
for (const mode of MODES) for (const N of SIZES) {
  const expect = { issue: 10 * N, revoke: 10, issueBatch_first: 10, issueBatch_second: 10, revokeFromBatch: 10 };
  for (const [t, n] of Object.entries(expect)) for (const step of STEPS[mode]) {
    const got = h.filter((r) => r.mode === mode && r.N === N && r.tx_type === t && r.step === step).length;
    if (got !== n) problems.push(`${mode} N=${N} ${t} ${step}: ${got} rows, expected ${n}`);
  }
}
if (problems.length) { console.error("Incomplete data:\n" + problems.join("\n")); process.exit(1); }

// gas of one run: sum of the given steps over all rows of a transaction type (one-by-one: all N diplomas)
const sumRun = (rows, mode, N, type, run, steps) =>
  rows.filter((r) => r.mode === mode && r.N === N && r.tx_type === type && r.run === run && steps.includes(r.step)).reduce((a, r) => a + r.gasUsed, 0);
const ALL = (mode) => STEPS[mode];

// one case: per run values, then mean and sd. `total` = every step, `propose`/`approve` = that step only (multisig).
function caseStat(mode, N, type, divide = 1) {
  const per = (steps) => stat(Array.from({ length: 10 }, (_, i) => sumRun(h, mode, N, type, i + 1, steps) / divide));
  const o = { total: per(ALL(mode)) };
  if (mode === "multisig") { o.propose = per(["propose"]); o.approve = per(["approve"]); }
  return o;
}
const S = { direct: {}, multisig: {} };
for (const mode of MODES) for (const N of SIZES) {
  const proofLen = stat(Array.from({ length: 10 }, (_, i) => +h.find((r) => r.mode === mode && r.N === N && r.run === i + 1 && r.tx_type === "issueBatch_first").proof_len));
  S[mode][N] = {
    oneByOneTotal: caseStat(mode, N, "issue"), oneByOnePer: caseStat(mode, N, "issue", N),
    batchFirstTotal: caseStat(mode, N, "issueBatch_first"), batchFirstPer: caseStat(mode, N, "issueBatch_first", N),
    batchSecondTotal: caseStat(mode, N, "issueBatch_second"),
    revoke: caseStat(mode, N, "revoke"), revokeFromBatch: caseStat(mode, N, "revokeFromBatch"), proofLen,
  };
}
const firstCheaper = (mode, k) => SIZES.find((N) => S[mode][N][k].total.mean < S[mode][N].oneByOneTotal.total.mean) ?? null; // smallest TESTED N
const cross = Object.fromEntries(MODES.map((m) => [m, { first: firstCheaper(m, "batchFirstTotal"), second: firstCheaper(m, "batchSecondTotal") }]));

// Version 2 results (kept in results/v2), direct calls only
const v2p = path.join(RES, "v2", "summary.json");
const V2 = fs.existsSync(v2p) ? JSON.parse(fs.readFileSync(v2p, "utf8")).hardhat : null;

// Clique check (one run, through the multisig) against the Hardhat multisig runs
const clique = [];
if (c.length) {
  const g = (t, N, step) => c.filter((r) => r.tx_type === t && r.N === N && r.step === step)[0].gasUsed;
  const cases = [
    ["issue, 1 diploma", "issue", 1, S.multisig[1].oneByOneTotal],
    ["issueBatch, 10 diplomas (first batch)", "issueBatch_first", 10, S.multisig[10].batchFirstTotal],
    ["issueBatch, 100 diplomas (second batch)", "issueBatch_second", 100, S.multisig[100].batchSecondTotal],
  ];
  for (const [what, t, N, hh] of cases) {
    const p = g(t, N, "propose"), a = g(t, N, "approve"), cl = p + a;
    clique.push({ what, propose: p, approve: a, clique: cl, hardhatMean: hh.total.mean, hardhatMin: hh.total.min, hardhatMax: hh.total.max,
      inRange: cl >= hh.total.min && cl <= hh.total.max, diffPct: (cl / hh.total.mean - 1) * 100 });
  }
}

// ---- summary.md ----
let md = "## 1. Direct calls (the issuer calls the registry itself): gas used, Hardhat, mean ± standard deviation over 10 runs\n\n";
md += "| N | One by one: total | One by one: per diploma | Batch (first): total | Batch (first): per diploma | Batch (second): total | Ratio one by one / first batch | Proof length (hashes) |\n|---:|---:|---:|---:|---:|---:|---:|---:|\n";
for (const N of SIZES) { const s = S.direct[N];
  md += `| ${N} | ${fmt(s.oneByOneTotal.total.mean)} ± ${fmt(s.oneByOneTotal.total.sd)} | ${fmt(s.oneByOnePer.total.mean)} ± ${fmt(s.oneByOnePer.total.sd, 1)} | ${fmt(s.batchFirstTotal.total.mean)} ± ${fmt(s.batchFirstTotal.total.sd)} | ${fmt(s.batchFirstPer.total.mean, 1)} ± ${fmt(s.batchFirstPer.total.sd, 1)} | ${fmt(s.batchSecondTotal.total.mean)} ± ${fmt(s.batchSecondTotal.total.sd)} | ${fmt(s.oneByOneTotal.total.mean / s.batchFirstTotal.total.mean, 2)} | ${fmt(s.proofLen.mean, 1)} |\n`; }
md += `\nSmallest tested N where the first batch is cheaper than issuing one by one: ${cross.direct.first ?? "none of the tested sizes"}. For the second batch: ${cross.direct.second ?? "none of the tested sizes"}.\n`;

md += "\n## 2. Through the University multisig (one proposal per call): gas used, mean ± standard deviation over 10 runs\n\n";
md += "`propose` = owner 1 creates the proposal (its first approval). `approve` = owner 2 approves, which also runs the call. Total = propose + approve. One by one = N proposals.\n\n";
md += "| N | One by one: total | per diploma | of which propose | of which approve | Batch (first): total | propose | approve | Batch (second): total |\n|---:|---:|---:|---:|---:|---:|---:|---:|---:|\n";
for (const N of SIZES) { const s = S.multisig[N];
  md += `| ${N} | ${fmt(s.oneByOneTotal.total.mean)} ± ${fmt(s.oneByOneTotal.total.sd)} | ${fmt(s.oneByOnePer.total.mean, 1)} ± ${fmt(s.oneByOnePer.total.sd, 1)} | ${fmt(s.oneByOnePer.propose.mean, 1)} | ${fmt(s.oneByOnePer.approve.mean, 1)} | ${fmt(s.batchFirstTotal.total.mean)} ± ${fmt(s.batchFirstTotal.total.sd)} | ${fmt(s.batchFirstTotal.propose.mean)} | ${fmt(s.batchFirstTotal.approve.mean)} | ${fmt(s.batchSecondTotal.total.mean)} ± ${fmt(s.batchSecondTotal.total.sd)} |\n`; }
md += `\nSmallest tested N where the first batch is cheaper than issuing one by one, through the multisig: ${cross.multisig.first ?? "none of the tested sizes"}. For the second batch: ${cross.multisig.second ?? "none of the tested sizes"}.\n`;
md += "(\"per diploma\", \"propose\" and \"approve\" in the one-by-one columns are per diploma, i.e. divided by N.)\n";

md += "\n## 3. Extra cost of the multisig (through the multisig minus direct), mean of 10 runs\n\n";
md += "| N | One by one, total | Extra | Factor | First batch, total | Extra | Factor | Second batch, total | Extra | Factor |\n|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|\n";
for (const N of SIZES) {
  const d = S.direct[N], m = S.multisig[N];
  const cell = (k) => `${fmt(m[k].total.mean)} | ${sgn(m[k].total.mean - d[k].total.mean)} | ${fmt(m[k].total.mean / d[k].total.mean, 2)}x`;
  md += `| ${N} | ${cell("oneByOneTotal")} | ${cell("batchFirstTotal")} | ${cell("batchSecondTotal")} |\n`; }

md += "\n## 4. Revocation of one diploma (reason \"withdrawn\"), mean ± standard deviation over 10 runs\n\n";
md += "| N | `revoke()` direct | `revokeFromBatch()` direct | Difference | `revoke()` multisig (propose + approve) | `revokeFromBatch()` multisig (propose + approve) | Extra for `revoke()` | Extra for `revokeFromBatch()` |\n|---:|---:|---:|---:|---:|---:|---:|---:|\n";
for (const N of SIZES) { const d = S.direct[N], m = S.multisig[N];
  md += `| ${N} | ${fmt(d.revoke.total.mean)} ± ${fmt(d.revoke.total.sd, 1)} | ${fmt(d.revokeFromBatch.total.mean)} ± ${fmt(d.revokeFromBatch.total.sd, 1)} | ${sgn(d.revokeFromBatch.total.mean - d.revoke.total.mean)} | ${fmt(m.revoke.total.mean)} ± ${fmt(m.revoke.total.sd, 1)} (${fmt(m.revoke.propose.mean)} + ${fmt(m.revoke.approve.mean)}) | ${fmt(m.revokeFromBatch.total.mean)} ± ${fmt(m.revokeFromBatch.total.sd, 1)} (${fmt(m.revokeFromBatch.propose.mean)} + ${fmt(m.revokeFromBatch.approve.mean)}) | ${sgn(m.revoke.total.mean - d.revoke.total.mean)} | ${sgn(m.revokeFromBatch.total.mean - d.revokeFromBatch.total.mean)} |\n`; }

if (V2) {
  md += "\n## 5. Version 3, direct calls, against version 2 (results/v2), mean of 10 runs\n\n";
  md += "Version 2 used the reason \"diploma withdrawn\" (17 bytes), version 3 uses \"withdrawn\" (9 bytes) and checks it against four codes.\n\n";
  md += "| N | issue one by one, per diploma: v2 | v3 | Difference | first batch: v2 | v3 | Difference | revoke: v2 | v3 | Difference | revokeFromBatch: v2 | v3 | Difference |\n|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|\n";
  for (const N of SIZES) { const o = V2[N], n = S.direct[N];
    const x = (a, b) => `${fmt(a, 1)} | ${fmt(b, 1)} | ${sgn(b - a, 1)}`;
    md += `| ${N} | ${x(o.oneByOnePer.mean, n.oneByOnePer.total.mean)} | ${x(o.batchFirstTotal.mean, n.batchFirstTotal.total.mean)} | ${x(o.revoke.mean, n.revoke.total.mean)} | ${x(o.revokeFromBatch.mean, n.revokeFromBatch.total.mean)} |\n`; }
}
if (clique.length) {
  md += "\n## 6. Clique check (one measurement, separate test contracts, through a multisig) against the Hardhat multisig runs\n\n| Case | propose | approve | Total on Clique | Hardhat mean | Hardhat min to max | Difference | Inside the Hardhat range |\n|---|---:|---:|---:|---:|---:|---:|---|\n";
  for (const x of clique) md += `| ${x.what} | ${fmt(x.propose)} | ${fmt(x.approve)} | ${fmt(x.clique)} | ${fmt(x.hardhatMean)} | ${fmt(x.hardhatMin)} to ${fmt(x.hardhatMax)} | ${sgn(x.diffPct, 2)} % | ${x.inRange ? "yes" : "no"} |\n`;
}
fs.writeFileSync(path.join(RES, "summary.md"), md);
fs.writeFileSync(path.join(RES, "summary.json"), JSON.stringify({ hardhat: S, crossover: cross, clique }, null, 2) + "\n");
console.log(md);

// ---- charts: line charts, log y axis (the batch line is unreadable on a linear one) ----
const C = { surface: "#ffffff", text: "#191919", muted: "#666666", grid: "#e6e6e6", one: "#257de0", batch: "#f47230" };
const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;");
function chart({ file, title, subtitle, ylabel, series }) {
  const W = 760, H = 490, L = 112, R = 24, T = 120, B = 64, pw = W - L - R, ph = H - T - B;
  const all = series.flatMap((s) => s.pts.flatMap((p) => [p.m + p.s, Math.max(p.m - p.s, 1)]));
  const lo = Math.floor(Math.log10(Math.min(...all))), hi = Math.ceil(Math.log10(Math.max(...all)));
  const y = (v) => T + ph - ((Math.log10(v) - lo) / (hi - lo)) * ph;
  const x = (i) => L + (pw / SIZES.length) * (i + 0.5);
  let g = "";
  for (let e = lo; e <= hi; e++) {
    g += `<line x1="${L}" x2="${W - R}" y1="${y(10 ** e)}" y2="${y(10 ** e)}" stroke="${C.grid}" stroke-width="1"/>`;
    g += `<text x="${L - 8}" y="${y(10 ** e) + 4}" text-anchor="end" font-size="12" fill="${C.muted}">${fmt(10 ** e)}</text>`;
  }
  SIZES.forEach((N, i) => { g += `<text x="${x(i)}" y="${T + ph + 20}" text-anchor="middle" font-size="12" fill="${C.muted}">${N}</text>`; });
  const draw = (s) => {
    const dash = s.dash ? ` stroke-dasharray="7 5"` : "";
    let o = `<polyline fill="none" stroke="${s.color}" stroke-width="2.5" stroke-linejoin="round"${dash} points="${s.pts.map((p, i) => `${x(i)},${y(p.m)}`).join(" ")}"/>`;
    s.pts.forEach((p, i) => {
      o += `<line x1="${x(i)}" x2="${x(i)}" y1="${y(p.m + p.s)}" y2="${y(Math.max(p.m - p.s, 1))}" stroke="${C.text}" stroke-width="1.5" stroke-linecap="round"/>`;
      o += s.dash
        ? `<rect x="${x(i) - 4.5}" y="${y(p.m) - 4.5}" width="9" height="9" fill="${s.color}" stroke="#ffffff" stroke-width="1.5"/>`
        : `<circle cx="${x(i)}" cy="${y(p.m)}" r="4.5" fill="${s.color}" stroke="#ffffff" stroke-width="1.5"/>`;
    });
    return o;
  };
  const legend = series.map((s, i) => {
    const gx = 24 + (i % 2) * 300, gy = 70 + Math.floor(i / 2) * 18;
    return `<g transform="translate(${gx},${gy})"><line x1="0" x2="26" y1="6" y2="6" stroke="${s.color}" stroke-width="2.5"${s.dash ? ` stroke-dasharray="7 5"` : ""}/><text x="34" y="11" font-size="13" fill="${C.text}">${esc(s.name)}</text></g>`;
  }).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif">
<title>${esc(title)}</title><desc>${esc(subtitle)}. ${series.map((s) => `${s.name}: ${s.pts.map((p, i) => `N=${SIZES[i]}: ${fmt(p.m)}`).join(", ")}`).join(". ")}.</desc>
<rect width="${W}" height="${H}" fill="${C.surface}"/>
<text x="24" y="34" font-size="17" font-weight="600" fill="${C.text}">${esc(title)}</text>
<text x="24" y="56" font-size="12" fill="${C.muted}">${esc(subtitle)}</text>
${legend}
${g}${series.map(draw).join("")}
<text x="${L + pw / 2}" y="${H - 14}" text-anchor="middle" font-size="13" fill="${C.text}">Number of diplomas N</text>
<text transform="translate(20,${T + ph / 2}) rotate(-90)" text-anchor="middle" font-size="13" fill="${C.text}">${esc(ylabel)}</text>
<line x1="${L}" x2="${W - R}" y1="${T + ph}" y2="${T + ph}" stroke="${C.muted}" stroke-width="1"/>
</svg>
`;
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, file), svg);
}
const pts = (mode, k) => SIZES.map((N) => ({ m: S[mode][N][k].total.mean, s: S[mode][N][k].total.sd }));
const four = (kOne, kBatch) => [
  { name: "One by one, direct", color: C.one, pts: pts("direct", kOne) },
  { name: "Batch, direct", color: C.batch, pts: pts("direct", kBatch) },
  { name: "One by one, through the multisig", color: C.one, dash: true, pts: pts("multisig", kOne) },
  { name: "Batch, through the multisig", color: C.batch, dash: true, pts: pts("multisig", kBatch) },
];
const sub = "Mean of 10 runs, error bars = standard deviation; batch = first batch of a contract; log scale";
chart({ file: "gas-total.svg", title: "Total gas to issue N diplomas", subtitle: sub, ylabel: "Total gas used (log scale)", series: four("oneByOneTotal", "batchFirstTotal") });
chart({ file: "gas-per-diploma.svg", title: "Gas per diploma", subtitle: sub, ylabel: "Gas per diploma (log scale)", series: four("oneByOnePer", "batchFirstPer") });
console.log("charts: experiments/gas/charts/gas-total.svg, gas-per-diploma.svg");
