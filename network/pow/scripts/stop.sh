#!/usr/bin/env bash
# Stops the 3 PoW nodes. Chain data is kept in data/ (use init.sh --force to wipe it).
set -euo pipefail
POW="$(cd "$(dirname "$0")/.." && pwd)"
# The variables are only needed so compose can parse the file.
UNIVERSITY_SIGNER=0x0 MINISTRY_SIGNER=0x0 docker compose -f "$POW/docker-compose.yml" down
