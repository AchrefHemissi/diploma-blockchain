// Summary of the 10-run campaign (README section 10.1).
// Usage: node experiments/consensus/summarize.js
//
// 1. Completeness check of runs 1 to 10 for pow and clique: every run present exactly once in every result
//    file, raw files present, all transfers confirmed, no clock-step flag. Problems are printed; nothing is hidden
//    and nothing is deleted or changed.
// 2. For each network: mean and sample standard deviation ACROSS the 10 run means of block time (timestamp gaps),
//    wall-clock block time, confirmation delay and CPU per node. Run 0 (trial), the "old difficulty" rows and
//    any run listed in results/invalid-runs.csv (network,run,reason) are excluded.
// 3. Writes results/summary.json, results/summary.md and one SVG chart per metric in charts/ (error bars =
//    standard deviation across the run means; the 10 run means are drawn as dots).
const fs = require("fs");
const path = require("path");

const RES = path.join(__dirname, "results");
const OUT = path.join(__dirname, "charts");
const NETS = ["pow", "clique"];
const NODES = ["university", "ministry", "verifier"];
const FIRST = 1, LAST = 10;

function readCsv(file) {
  const p = path.join(RES, file);
  if (!fs.existsSync(p)) return [];
  const [head, ...lines] = fs.readFileSync(p, "utf8").trim().split("\n");
  const cols = head.split(",");
  return lines.filter(Boolean).map((l) => { const v = l.split(","); const o = {}; cols.forEach((c, i) => (o[c] = v[i] === undefined ? "" : v[i])); return o; });
}
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const sd = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };

const runs = readCsv("runs.csv"), cpu = readCsv("cpu-summary.csv"), conf = readCsv("confirmation-summary.csv"), bt = readCsv("block-time.csv");
const invalid = readCsv("invalid-runs.csv");
const isInvalid = (net, run) => invalid.some((r) => r.network === net && Number(r.run) === Number(run));
const inRange = (run) => run !== "" && Number(run) >= FIRST && Number(run) <= LAST;

// ---------- 1. completeness ----------
const problems = [], warnings = [];
const rawFiles = fs.readdirSync(RES);
for (const net of NETS) {
  for (let r = FIRST; r <= LAST; r++) {
    const rows = (arr, f) => arr.filter((x) => x.network === net && Number(x.run) === r && f(x));
    const checks = [
      ["runs.csv", rows(runs, () => true).length, 1],
      ["block-time.csv", rows(bt, (x) => x.run !== "").length, 1],
      ["confirmation-summary.csv", rows(conf, () => true).length, 1],
      ["cpu-summary.csv (3 nodes)", rows(cpu, () => true).length, 3],
      ["raw cpu file", rawFiles.filter((f) => f.startsWith(`cpu-${net}-run${r}-`)).length, 1],
      ["raw confirmation file", rawFiles.filter((f) => f.startsWith(`confirmation-${net}-run${r}-`)).length, 1],
    ];
    for (const [what, got, want] of checks) if (got !== want) problems.push(`${net} run ${r}: ${what} has ${got} row(s)/file(s), expected ${want}`);
    for (const c of rows(conf, () => true)) if (c.confirmed !== c.count) warnings.push(`${net} run ${r}: only ${c.confirmed} of ${c.count} transfers confirmed`);
    for (const f of rawFiles.filter((f) => f.startsWith(`confirmation-${net}-run${r}-`))) {
      const lines = fs.readFileSync(path.join(RES, f), "utf8").trim().split("\n");
      const cols = lines[0].split(",");
      const iFlag = cols.indexOf("clock_flag"), iSt = cols.indexOf("status");
      for (const l of lines.slice(1)) { const v = l.split(","); if (iFlag >= 0 && v[iFlag]) warnings.push(`${net} run ${r}: a transfer was flagged "${v[iFlag]}"`); if (iSt >= 0 && v[iSt] !== "ok") warnings.push(`${net} run ${r}: transfer status "${v[iSt]}"`); }
    }
    for (const b of rows(bt, (x) => x.run !== "")) {
      const ratio = Number(b.wall_seconds) / Number(b.wall_seconds_monotonic);
      if (!(ratio > 0.95 && ratio < 1.0)) warnings.push(`${net} run ${r}: Date.now / monotonic elapsed ratio ${ratio.toFixed(3)} (usual 0.97): possible clock step in the wall-clock window`);
    }
    if (isInvalid(net, r)) warnings.push(`${net} run ${r}: listed as invalid in results/invalid-runs.csv, excluded from the averages`);
  }
  const extra = runs.filter((x) => x.network === net && !inRange(x.run) && Number(x.run) !== 0);
  for (const e of extra) problems.push(`${net}: unexpected run number ${e.run} in runs.csv`);
}
console.log("== Completeness check (runs " + FIRST + " to " + LAST + ")");
console.log(problems.length ? problems.map((p) => "PROBLEM  " + p).join("\n") : "no missing or duplicate run numbers");
console.log(warnings.length ? warnings.map((p) => "WARNING  " + p).join("\n") : "no warnings (all transfers confirmed, no clock-step sign)");

// ---------- 2. statistics ----------
const keep = (net) => (x) => x.network === net && inRange(x.run) && !isInvalid(net, x.run);
const summary = {};
for (const net of NETS) {
  const s = (vals) => ({ n: vals.length, mean: mean(vals), sd: sd(vals), values: vals });
  const btRows = bt.filter(keep(net)).filter((x) => x.run !== "").sort((a, b) => a.run - b.run);
  summary[net] = {
    runs: btRows.map((x) => Number(x.run)),
    blockTime: s(btRows.map((x) => Number(x.mean_s))),
    wallBlockTime: s(btRows.map((x) => Number(x.wall_block_time_s)).filter((x) => Number.isFinite(x))),
    confirmationS: s(conf.filter(keep(net)).sort((a, b) => a.run - b.run).filter((x) => x.mean_ms !== "").map((x) => Number(x.mean_ms) / 1000)),
    cpu: Object.fromEntries(NODES.map((n) => [n, s(cpu.filter(keep(net)).filter((x) => x.node === n).sort((a, b) => a.run - b.run).map((x) => Number(x.mean_pct)))])),
  };
}
fs.writeFileSync(path.join(RES, "summary.json"), JSON.stringify(summary, null, 2) + "\n");

const f = (m, d) => `${m.mean.toFixed(d)} ± ${m.sd.toFixed(d)}`;
const row = (label, get, d) => `| ${label} | ${f(get(summary.pow), d)} | ${f(get(summary.clique), d)} |`;
const md = [
  "| Metric (mean ± SD across the run means) | PoW | Clique |",
  "|---|---|---|",
  row("CPU University (% of one core)", (x) => x.cpu.university, 1),
  row("CPU Ministry (% of one core)", (x) => x.cpu.ministry, 1),
  row("CPU Verifier (% of one core)", (x) => x.cpu.verifier, 2),
  row("Block time, timestamp gaps (s)", (x) => x.blockTime, 2),
  row("Block time, wall clock (s)", (x) => x.wallBlockTime, 2),
  row("Confirmation delay (s)", (x) => x.confirmationS, 2),
  `| Runs used | ${summary.pow.blockTime.n} | ${summary.clique.blockTime.n} |`,
].join("\n");
fs.writeFileSync(path.join(RES, "summary.md"), md + "\n");
console.log("\n== Summary\n" + md);

// ---------- 3. charts (static SVG) ----------
const C = { surface: "#ffffff", text: "#191919", muted: "#666666", grid: "#e6e6e6", pow: "#257de0", clique: "#f47230" }; // categorical slots 1 and 2
const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;");
function niceMax(v) { const p = 10 ** Math.floor(Math.log10(v)); for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p; return 10 * p; }
function barTop(x, y, w, h, r) { // rounded data end (top), flat baseline
  if (h <= 0) return "";
  const rr = Math.min(r, h, w / 2);
  return `M${x},${y + h} V${y + rr} Q${x},${y} ${x + rr},${y} H${x + w - rr} Q${x + w},${y} ${x + w},${y + rr} V${y + h} Z`;
}
function chart({ file, title, subtitle, unit, groups, decimals }) {
  const W = 760, H = 460, L = 74, R = 24, T = 96, B = 64;
  const pw = W - L - R, ph = H - T - B;
  const top = Math.max(...groups.flatMap((g) => g.series.map((s) => Math.max(s.m.mean + s.m.sd, ...s.m.values))));
  const ymax = niceMax(top * 1.12);
  const y = (v) => T + ph - (v / ymax) * ph;
  const gw = pw / groups.length, bw = groups.length > 1 ? 44 : 64, gap = 18;
  let g = "";
  const ticks = 5;
  for (let i = 0; i <= ticks; i++) {
    const v = (ymax / ticks) * i;
    g += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="${C.grid}" stroke-width="1"/>`;
    g += `<text x="${L - 8}" y="${y(v) + 4}" text-anchor="end" font-size="12" fill="${C.muted}">${+v.toFixed(2)}</text>`;
  }
  g += `<text x="16" y="${T + ph / 2}" text-anchor="middle" font-size="12" fill="${C.muted}" transform="rotate(-90 16 ${T + ph / 2})">${esc(unit)}</text>`;
  groups.forEach((grp, gi) => {
    const cx = L + gw * gi + gw / 2;
    const total = grp.series.length * bw + (grp.series.length - 1) * gap;
    grp.series.forEach((s, si) => {
      const x = cx - total / 2 + si * (bw + gap);
      const h = (s.m.mean / ymax) * ph;
      g += `<path d="${barTop(x, y(s.m.mean), bw, h, 4)}" fill="${s.color}"><title>${esc(s.name)}: ${s.m.mean.toFixed(decimals)} ± ${s.m.sd.toFixed(decimals)} ${esc(unit)} (n=${s.m.n})</title></path>`;
      const mid = x + bw / 2, lo = Math.max(0, s.m.mean - s.m.sd), hi = s.m.mean + s.m.sd;
      g += `<g stroke="${C.text}" stroke-width="2" stroke-linecap="round"><line x1="${mid}" x2="${mid}" y1="${y(lo)}" y2="${y(hi)}"/><line x1="${mid - 6}" x2="${mid + 6}" y1="${y(hi)}" y2="${y(hi)}"/><line x1="${mid - 6}" x2="${mid + 6}" y1="${y(lo)}" y2="${y(lo)}"/></g>`;
      s.m.values.forEach((v, k) => { // the run means, jittered deterministically
        const jx = mid + ((k % 5) - 2) * 6 + (k >= 5 ? 3 : 0);
        g += `<circle cx="${jx}" cy="${y(v)}" r="3.4" fill="${C.surface}" stroke="${C.text}" stroke-width="1.5"></circle>`;
      });
      g += `<text x="${mid}" y="${y(Math.max(hi, ...s.m.values)) - 10}" text-anchor="middle" font-size="12" font-weight="600" fill="${C.text}">${s.m.mean.toFixed(decimals)} ± ${s.m.sd.toFixed(decimals)}</text>`;
    });
    g += `<text x="${cx}" y="${T + ph + 22}" text-anchor="middle" font-size="13" fill="${C.text}">${esc(grp.label)}</text>`;
  });
  g += `<line x1="${L}" x2="${W - R}" y1="${T + ph}" y2="${T + ph}" stroke="${C.muted}" stroke-width="1"/>`;
  const legend = groups[0].series.map((s, i) => `<g transform="translate(${W - R - 150 + i * 80},34)"><rect width="12" height="12" rx="2" fill="${s.color}"/><text x="18" y="11" font-size="13" fill="${C.text}">${esc(s.name)}</text></g>`).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif">
<title>${esc(title)}</title><desc>${esc(subtitle)}. Values: ${groups.map((gr) => gr.label + ": " + gr.series.map((s) => s.name + " " + s.m.mean.toFixed(decimals) + " ± " + s.m.sd.toFixed(decimals)).join(", ")).join("; ")} (${esc(unit)}).</desc>
<rect width="${W}" height="${H}" fill="${C.surface}"/>
<text x="24" y="34" font-size="17" font-weight="600" fill="${C.text}">${esc(title)}</text>
<text x="24" y="56" font-size="12" fill="${C.muted}">${esc(subtitle)}</text>
${legend}
${g}
</svg>
`;
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, file), svg);
}
const withRuns = (net, m) => ({ ...m, runs: summary[net].runs });
const series = (get, d) => [{ name: "PoW", color: C.pow, m: withRuns("pow", get(summary.pow)) }, { name: "Clique", color: C.clique, m: withRuns("clique", get(summary.clique)) }];
const sub = "Mean of the 10 run means, error bars = standard deviation across runs, dots = individual runs";
chart({ file: "cpu-idle.svg", title: "CPU per node while idle (no transactions)", subtitle: sub, unit: "% of one CPU core", decimals: 1,
  groups: NODES.map((n) => ({ label: n[0].toUpperCase() + n.slice(1), series: series((x) => x.cpu[n]) })) });
chart({ file: "block-time.svg", title: "Block time (timestamp gaps)", subtitle: sub, unit: "seconds", decimals: 2,
  groups: [{ label: "Mean gap between blocks", series: series((x) => x.blockTime) }] });
chart({ file: "confirmation.svg", title: "Confirmation delay (send to receipt)", subtitle: sub, unit: "seconds", decimals: 2,
  groups: [{ label: "10 transfers per run", series: series((x) => x.confirmationS) }] });
console.log("\ncharts written to experiments/consensus/charts/ (cpu-idle.svg, block-time.svg, confirmation.svg)");
