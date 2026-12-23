#!/usr/bin/env python3
"""Generate sections/appendix-states.tex from experiments/resilience/results/*/states.jsonl.
Run from the repository root: python3 -I report/tools/make-appendix.py"""
import json, os
R = "experiments/resilience/results"
tests = [("verifier-stop", "Test a: stop the Verifier"),
         ("verifier-disconnect", "Test b: disconnect the Verifier"),
         ("split-reconnect", "Tests c and d: split and reconnect"),
         ("ministry-stop", "Test e: stop the Ministry")]
nets = [("pow", "PoW"), ("clique", "Clique")]
out = []
out.append(r"""\section{States of the three nodes in the resilience tests}
\label{app:states}

Each cell shows \emph{block number, first 8 hex digits of the block hash, peers, pending transactions}. If the queued count is not zero it is added as ``+q''. A star marks a node whose state could not be read. The values come from the file \texttt{states.jsonl} of each test folder in \texttt{experiments/resilience/results/}. The labels are those written by the test scripts, in the order recorded. Block numbers and hashes of the three nodes should be read side by side: equal values mean the nodes agree.

\begingroup
\footnotesize
\setlength{\tabcolsep}{3pt}
""")
for t, title in tests:
    for n, nn in nets:
        p = f"{R}/{n}-{t}/states.jsonl"
        rows = [json.loads(l) for l in open(p) if l.strip()]
        out.append(f"% source: {p}\n")
        out.append(r"\begin{longtable}{@{}p{3.1cm}lll@{}}" + "\n")
        out.append(r"\caption{" + f"{title}, {nn}. Cell: block, hash (8 digits), peers, pending." + r"}\\" + "\n")
        out.append(r"\toprule" + "\nState & University & Ministry & Verifier \\\\\n\\midrule\n\\endfirsthead\n")
        out.append(r"\toprule" + "\nState & University & Ministry & Verifier \\\\\n\\midrule\n\\endhead\n\\bottomrule\n\\endfoot\n")
        for r in rows:
            cells = []
            for node in ("university", "ministry", "verifier"):
                d = r["nodes"].get(node, {})
                if not d or d.get("block") is None:
                    cells.append("n/a*"); continue
                h = (d.get("hash") or "")[2:10]
                q = d.get("queued", 0)
                pend = f"{d.get('pending', 0)}" + (f"+{q}q" if q else "")
                cells.append(f"{d['block']}, {h}, {d.get('peers')}p, {pend}")
            lab = r["label"].replace("_", r"\_")
            out.append(r"\texttt{" + lab + "} & " + " & ".join(cells) + " \\\\\n")
        out.append("\\end{longtable}\n\n")
out.append("\\endgroup\n")
open("report/sections/appendix-states.tex", "w").write("".join(out))
print("ok")
