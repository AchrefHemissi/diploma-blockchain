#!/usr/bin/env bash
# CPU usage of the 3 containers of one network, sampled about every 2 s.
# Usage: experiments/consensus/cpu.sh <pow|clique> [seconds=120] [run-number]
# Raw samples: results/cpu-<net>[-run<N>]-<UTC time>.csv (utc_time,network,node,cpu_percent).
# One summary row per node is appended to results/cpu-summary.csv.
# Prints mean and sample standard deviation per node. docker stats: 100% = one full CPU core
# (a container using 2 cores shows 200%).
set -euo pipefail
NET="${1:-}"; SECS="${2:-120}"; RUN="${3:-}"
[[ "$NET" == "pow" || "$NET" == "clique" ]] || { echo "Usage: $0 <pow|clique> [seconds=120] [run-number]" >&2; exit 2; }
DIR="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$DIR/results"
OUT="$DIR/results/cpu-$NET${RUN:+-run$RUN}-$(date -u +%Y%m%dT%H%M%SZ).csv"
echo "utc_time,network,node,cpu_percent" > "$OUT"
for n in university ministry verifier; do
  [[ "$(docker inspect -f '{{.State.Running}}' "$NET-$n" 2>/dev/null)" == "true" ]] || { echo "container $NET-$n is not running" >&2; exit 1; }
done

END=$(( $(date +%s) + SECS ))
while (( $(date +%s) < END )); do
  T0=$(date +%s.%N)
  TS=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  docker stats --no-stream --format '{{.Name}} {{.CPUPerc}}' "$NET-university" "$NET-ministry" "$NET-verifier" \
    | tr -d '\r' | awk -v ts="$TS" -v net="$NET" '{sub("^" net "-","",$1); sub("%","",$2); print ts "," net "," $1 "," $2}' >> "$OUT"
  # keep a ~2 s cadence (docker stats itself takes about 1 s)
  SLEEP=$(awk -v t0="$T0" -v t1="$(date +%s.%N)" 'BEGIN{s=2-(t1-t0); print (s>0?s:0)}')
  sleep "$SLEEP"
done

echo "Raw samples: $OUT"
echo "CPU % per node (100% = one full core), $NET:"
node -e '
  const fs=require("fs");
  const rows=fs.readFileSync(process.argv[1],"utf8").trim().split("\n").slice(1).map(l=>l.split(","));
  const sum=process.argv[2];
  if(!fs.existsSync(sum)) fs.writeFileSync(sum,"utc_time,run,network,node,samples,mean_pct,std_pct\n");
  for(const n of ["university","ministry","verifier"]){
    const v=rows.filter(r=>r[2]===n).map(r=>parseFloat(r[3]));
    const m=v.reduce((a,b)=>a+b,0)/v.length;
    const s=v.length>1?Math.sqrt(v.reduce((a,x)=>a+(x-m)**2,0)/(v.length-1)):0;
    console.log(n.padEnd(11),"samples="+v.length,"mean="+m.toFixed(1)+"%","std="+s.toFixed(1)+"%");
    fs.appendFileSync(sum,[new Date().toISOString(),process.argv[3],rows[0][1],n,v.length,m.toFixed(2),s.toFixed(2)].join(",")+"\n");
  }' "$OUT" "$DIR/results/cpu-summary.csv" "$RUN"
