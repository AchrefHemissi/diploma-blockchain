#!/usr/bin/env bash
# Runs run-all.sh for run numbers first..last on one network, one after another.
# Usage: experiments/consensus/campaign.sh <pow|clique> <first-run> <last-run> [run-all.sh options...]
# Stops at the first failing run (nothing after it is started). To resume after a failure, start again
# from the run that failed: campaign.sh <net> <that run> <last-run>. Any extra option (for example --settle=30)
# is passed to every run-all.sh call. Runs are numbered by you, so a resumed campaign keeps the same numbers.
set -uo pipefail
NET="${1:-}"; FIRST="${2:-}"; LAST="${3:-}"; shift 3 2>/dev/null || true
[[ "$NET" == "pow" || "$NET" == "clique" ]] && [[ "$FIRST" =~ ^[0-9]+$ ]] && [[ "$LAST" =~ ^[0-9]+$ ]] && (( FIRST <= LAST )) \
  || { echo "Usage: $0 <pow|clique> <first-run> <last-run> [run-all.sh options]" >&2; exit 2; }
HERE="$(cd "$(dirname "$0")" && pwd)"
for (( r = FIRST; r <= LAST; r++ )); do
  echo "######## campaign: $NET run $r of $FIRST..$LAST ($(date -u +%H:%M:%SZ)) ########"
  if ! "$HERE/run-all.sh" "$NET" "$r" "$@"; then
    echo "######## campaign STOPPED: run $r failed. Fix the cause, then resume with: $0 $NET $r $LAST $* ########" >&2
    exit 1
  fi
done
echo "######## campaign done: $NET runs $FIRST..$LAST ########"
