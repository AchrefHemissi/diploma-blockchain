#!/usr/bin/env bash
# Stops the 3 Clique nodes. Chain data is kept in data/ (use init.sh --force to wipe it).
set -euo pipefail
CLIQUE="$(cd "$(dirname "$0")/.." && pwd)"
# The variables are only needed so compose can parse the file.
UNIVERSITY_SIGNER=0x0 MINISTRY_SIGNER=0x0 docker compose -f "$CLIQUE/docker-compose.yml" down
