// Summary of the gas measurements (README section 10.2).
// Usage: node experiments/gas/summarize.js
// Reads results/gas-hardhat.csv (10 runs per case) and results/gas-clique.csv (one short check, if present).
// Writes results/summary.json, results/summary.md and two SVG charts in charts/ (same style as experiments/consensus/charts).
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
  return lines.filter(Boolean).map((l) => { const v = l.split(","); const o = {}; cols.forEach((c, i) => (o[c] = v[i] ?? "")); o.N = +o.N; o.run = +o.run; o.gasUsed = +o.gasUsed; return o; });
}
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const sd = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const stat = (a) => ({ mean: mean(a), sd: sd(a), n: a.length, min: Math.min(...a), max: Math.max(...a) });
const fmt = (x, d = 0) => x.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });

const h = readCsv("gas-hardhat.csv"), c = readCsv("gas-clique.csv");
if (!h.length) { console.error("results/gas-hardhat.csv is missing: run measure.js first"); process.exit(1); }
const problems = [];
for (const N of SIZES) {
  const expect = { issue: 10 * N, revoke: 10, issueBatch_first: 10, issueBatch_second: 10, revokeFromBatch: 10 };
  for (const [t, n] of Object.entries(expect)) { const got = h.filter((r) => r.N === N && r.tx_type === t).length; if (got !== n) problems.push(`N=${N} ${t}: ${got} rows, expected ${n}`); }
}
if (problems.length) { console.error("Incomplete data:\n" + problems.join("\n")); process.exit(1); }

const S = {};
for (const N of SIZES) {
  const rowsN = h.filter((r) => r.N === N);
  const totals = [], per = [], firstB = [], secondB = [], proofLen = [], rev = [], revB = [];
  for (let run = 1; run <= 10; run++) {
    const iss = rowsN.filter((r) => r.run === run && r.tx_type === "issue").map((r) => r.gasUsed);
    totals.push(iss.reduce((a, b) => a + b, 0)); per.push(mean(iss));
    firstB.push(rowsN.find((r) => r.run === run && r.tx_type === "issueBatch_first").gasUsed);
    secondB.push(rowsN.find((r) => r.run === run && r.tx_type === "issueBatch_second").gasUsed);
    proofLen.push(+rowsN.find((r) => r.run === run && r.tx_type === "issueBatch_first").proof_len);
    rev.push(rowsN.find((r) => r.run === run && r.tx_type === "revoke").gasUsed);
    revB.push(rowsN.find((r) => r.run === run && r.tx_type === "revokeFromBatch").gasUsed);
  }
  const one = stat(totals), bf = stat(firstB), bs = stat(secondB);
  S[N] = { oneByOneTotal: one, oneByOnePer: stat(per), batchFirstTotal: bf, batchFirstPer: stat(firstB.map((x) => x / N)),
    batchSecondTotal: bs, batchSecondPer: stat(secondB.map((x) => x / N)), proofLen: stat(proofLen),
    ratioFirst: one.mean / bf.mean, ratioSecond: one.mean / bs.mean, revoke: stat(rev), revokeFromBatch: stat(revB) };
}
const firstCheaper = (k) => SIZES.find((N) => S[N][k].mean < S[N].oneByOneTotal.mean) ?? null; // smallest TESTED N, no interpolation
const cross = { first: firstCheaper("batchFirstTotal"), second: firstCheaper("batchSecondTotal") };

// Clique check vs Hardhat (one run on Clique: compare with the Hardhat mean and range)
const clique = [];
if (c.length) {
  const g = (t, N) => c.filter((r) => r.tx_type === t && r.N === N).map((r) => r.gasUsed);
  const cases = [
    ["issue, 1 diploma", g("issue", 1)[0], S[1].oneByOneTotal],
    ["issue one by one, 10 diplomas (total)", g("issue", 10).reduce((a, b) => a + b, 0), S[10].oneByOneTotal],
    ["issueBatch, 10 diplomas (first batch)", g("issueBatch_first", 10)[0], S[10].batchFirstTotal],
    ["issueBatch, 100 diplomas (second batch)", g("issueBatch_second", 100)[0], S[100].batchSecondTotal],
  ];
  for (const [what, cl, hh] of cases) clique.push({ what, clique: cl, hardhatMean: hh.mean, hardhatMin: hh.min, hardhatMax: hh.max, inRange: cl >= hh.min && cl <= hh.max, diffPct: (cl / hh.mean - 1) * 100 });
}

// ---- summary.md ----
let md = "## Gas used, Hardhat network, mean ± standard deviation over 10 runs (new contract and new random hashes per run)\n\n";
md += "| N | One by one: total | One by one: per diploma | Batch (first): total | Batch (first): per diploma | Batch (second): total | Ratio one by one / first batch | Proof length (hashes) |\n|---:|---:|---:|---:|---:|---:|---:|---:|\n";
for (const N of SIZES) { const s = S[N];
  md += `| ${N} | ${fmt(s.oneByOneTotal.mean)} ± ${fmt(s.oneByOneTotal.sd)} | ${fmt(s.oneByOnePer.mean)} ± ${fmt(s.oneByOnePer.sd, 1)} | ${fmt(s.batchFirstTotal.mean)} ± ${fmt(s.batchFirstTotal.sd)} | ${fmt(s.batchFirstPer.mean, 1)} ± ${fmt(s.batchFirstPer.sd, 1)} | ${fmt(s.batchSecondTotal.mean)} ± ${fmt(s.batchSecondTotal.sd)} | ${fmt(s.ratioFirst, 2)} | ${fmt(s.proofLen.mean, 1)} |\n`; }
md += `\nSmallest tested N where the first batch is cheaper than issuing one by one: ${cross.first ?? "none of the tested sizes"}. For the second batch: ${cross.second ?? "none of the tested sizes"}.\n`;
md += "\n## Revocation of one diploma, mean ± standard deviation over 10 runs (same reason, \"diploma withdrawn\")\n\n| N | revoke() (issued one by one) | revokeFromBatch() (issued in a batch) | Difference |\n|---:|---:|---:|---:|\n";
for (const N of SIZES) { const s = S[N]; md += `| ${N} | ${fmt(s.revoke.mean)} ± ${fmt(s.revoke.sd, 1)} | ${fmt(s.revokeFromBatch.mean)} ± ${fmt(s.revokeFromBatch.sd, 1)} | ${s.revokeFromBatch.mean - s.revoke.mean >= 0 ? "+" : ""}${fmt(s.revokeFromBatch.mean - s.revoke.mean)} |\n`; }
if (clique.length) {
  md += "\n## Clique check (one measurement, separate test registry) against the Hardhat runs\n\n| Case | Clique | Hardhat mean | Hardhat min to max | Difference | Inside the Hardhat range |\n|---|---:|---:|---:|---:|---|\n";
  for (const x of clique) md += `| ${x.what} | ${fmt(x.clique)} | ${fmt(x.hardhatMean)} | ${fmt(x.hardhatMin)} to ${fmt(x.hardhatMax)} | ${x.diffPct >= 0 ? "+" : ""}${x.diffPct.toFixed(2)} % | ${x.inRange ? "yes" : "no"} |\n`;
}
fs.writeFileSync(path.join(RES, "summary.md"), md);
fs.writeFileSync(path.join(RES, "summary.json"), JSON.stringify({ hardhat: S, crossover: cross, clique }, null, 2) + "\n");
console.log(md);

// ---- charts: line charts, log y axis (the batch line is unreadable on a linear one) ----
const C = { surface: "#ffffff", text: "#191919", muted: "#666666", grid: "#e6e6e6", one: "#257de0", batch: "#f47230" };
const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;");
function chart({ file, title, subtitle, ylabel, one, batch }) {
  const W = 760, H = 460, L = 84, R = 24, T = 96, B = 64, pw = W - L - R, ph = H - T - B;
  const all = [...one, ...batch].flatMap((p) => [p.m + p.s, Math.max(p.m - p.s, 1)]);
  const lo = Math.floor(Math.log10(Math.min(...all))), hi = Math.ceil(Math.log10(Math.max(...all)));
  const y = (v) => T + ph - ((Math.log10(v) - lo) / (hi - lo)) * ph;
  const x = (i) => L + (pw / SIZES.length) * (i + 0.5);
  let g = "";
  for (let e = lo; e <= hi; e++) {
    g += `<line x1="${L}" x2="${W - R}" y1="${y(10 ** e)}" y2="${y(10 ** e)}" stroke="${C.grid}" stroke-width="1"/>`;
    g += `<text x="${L - 8}" y="${y(10 ** e) + 4}" text-anchor="end" font-size="12" fill="${C.muted}">${fmt(10 ** e)}</text>`;
  }
  SIZES.forEach((N, i) => { g += `<text x="${x(i)}" y="${T + ph + 20}" text-anchor="middle" font-size="12" fill="${C.muted}">${N}</text>`; });
  const series = (pts, col, other) => {
    let s = `<polyline fill="none" stroke="${col}" stroke-width="2.5" stroke-linejoin="round" points="${pts.map((p, i) => `${x(i)},${y(p.m)}`).join(" ")}"/>`;
    pts.forEach((p, i) => {
      s += `<g stroke="${C.text}" stroke-width="1.5" stroke-linecap="round"><line x1="${x(i)}" x2="${x(i)}" y1="${y(p.m + p.s)}" y2="${y(Math.max(p.m - p.s, 1))}"/></g>`;
      s += `<circle cx="${x(i)}" cy="${y(p.m)}" r="4.5" fill="${col}" stroke="#ffffff" stroke-width="1.5"/>`;
      s += `<text x="${x(i)}" y="${y(p.m) + (p.m >= other[i].m ? -12 : 22)}" text-anchor="middle" font-size="12" font-weight="600" fill="${C.text}">${fmt(p.m)}</text>`;
    });
    return s;
  };
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif">
<title>${esc(title)}</title><desc>${esc(subtitle)}. One by one: ${one.map((p, i) => `N=${SIZES[i]}: ${fmt(p.m)}`).join(", ")}. Batch: ${batch.map((p, i) => `N=${SIZES[i]}: ${fmt(p.m)}`).join(", ")}.</desc>
<rect width="${W}" height="${H}" fill="${C.surface}"/>
<text x="24" y="34" font-size="17" font-weight="600" fill="${C.text}">${esc(title)}</text>
<text x="24" y="56" font-size="12" fill="${C.muted}">${esc(subtitle)}</text>
<g transform="translate(540,70)"><rect width="12" height="12" rx="2" fill="${C.one}"/><text x="18" y="11" font-size="13" fill="${C.text}">One by one</text></g><g transform="translate(646,70)"><rect width="12" height="12" rx="2" fill="${C.batch}"/><text x="18" y="11" font-size="13" fill="${C.text}">Batch</text></g>
${g}${series(one, C.one, batch)}${series(batch, C.batch, one)}
<text x="${L + pw / 2}" y="${H - 14}" text-anchor="middle" font-size="13" fill="${C.text}">Number of diplomas N</text>
<text transform="translate(18,${T + ph / 2}) rotate(-90)" text-anchor="middle" font-size="13" fill="${C.text}">${esc(ylabel)}</text>
<line x1="${L}" x2="${W - R}" y1="${T + ph}" y2="${T + ph}" stroke="${C.muted}" stroke-width="1"/>
</svg>
`;
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, file), svg);
}
const pts = (k) => SIZES.map((N) => ({ m: S[N][k].mean, s: S[N][k].sd }));
chart({ file: "gas-total.svg", title: "Total gas to issue N diplomas", subtitle: "Mean of 10 runs, error bars = standard deviation; batch = first batch of a contract; log scale",
  ylabel: "Total gas used (log scale)", one: pts("oneByOneTotal"), batch: pts("batchFirstTotal") });
chart({ file: "gas-per-diploma.svg", title: "Gas per diploma", subtitle: "Mean of 10 runs, error bars = standard deviation; batch = first batch of a contract; log scale",
  ylabel: "Gas per diploma (log scale)", one: pts("oneByOnePer"), batch: pts("batchFirstPer") });
console.log("charts: experiments/gas/charts/gas-total.svg, gas-per-diploma.svg");
