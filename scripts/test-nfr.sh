#!/usr/bin/env bash
# Measures NFR-2 (100 payments per second for a minute) and NFR-3 (one
# biller down) on a stack of its own, with a new database that is deleted
# at the end. Needs only Docker. Takes about 5 minutes.
#
#   scripts/test-nfr.sh             both tests
#   RATE=50 scripts/test-nfr.sh     another rate
#
# It uses the same ports as PayLink itself: stop that first. The results
# are printed and saved in nfr-results.md (not in git).
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"
export PAYLINK_VERSION=nfr
# One machine sends everything, which the per-client limit would refuse.
export RATE_LIMIT=1000000
project=paylink-nfr
results="$root/nfr-results.md"
compose() { docker compose -p "$project" "$@"; }

if [ -n "$(docker ps -q --filter 'publish=3000')" ]; then
  echo "Something already uses port 3000. Stop PayLink first: docker compose -p paylink stop" >&2
  exit 1
fi
trap 'compose down -v --remove-orphans >/dev/null 2>&1 || true' EXIT

run() { # the tests run inside the API's image, so nothing else is installed
  compose run --rm --no-deps -T \
    -v "$root/api/scripts:/app/scripts:ro" \
    -e BASE_URL=http://api:3000 -e RATE="${RATE:-100}" -e DURATION="${DURATION:-60}" \
    api node "scripts/$1"
}

compose up -d --build --wait --wait-timeout 180
{
  echo "# NFR results"
  echo
  echo "Commit $(git rev-parse --short HEAD 2>/dev/null || echo unknown), $(date -u '+%Y-%m-%d %H:%M UTC'), $(nproc) CPUs, $(uname -sr)"
} >"$results"

code=0
run nfr-resilience.mjs | tee -a "$results" || code=1
run nfr-load.mjs | tee -a "$results" || code=1
echo
echo "Saved in $results"
exit "$code"
