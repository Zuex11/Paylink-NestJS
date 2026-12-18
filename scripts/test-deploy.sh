#!/usr/bin/env bash
# Rehearses a deploy on real Docker: a good version, a broken one that must
# be rolled back, a second good one, and a rollback by hand. The payments
# data (here: a marker row) must survive all of it. CI runs this on every
# push. It uses its own PAYLINK_HOME and deletes its containers at the end,
# so do NOT run it on the laptop that serves the real deployment.
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
export PAYLINK_HOME="$work/home"
export PAYLINK_PROJECT=paylink-rehearsal
export HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-90}"
failed=0

cleanup() {
  docker compose -p "$PAYLINK_PROJECT" down -v --remove-orphans >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

check() { # check "what" actual expected
  if [ "$2" = "$3" ]; then
    echo "  ok    $1"
  else
    echo "  FAIL  $1: expected '$3', got '$2'"
    failed=1
  fi
}
image() { docker inspect -f '{{.Config.Image}}' "$PAYLINK_PROJECT-api-1" 2>/dev/null || echo none; }
current() { cat "$PAYLINK_HOME/current" 2>/dev/null || echo none; }
sql() { docker exec "$PAYLINK_PROJECT-db-1" psql -U paylink -d paylink -tAc "$1"; }
healthy() { curl -fs http://localhost:3000/health | grep -q '"database":"up"' && echo yes || echo no; }

copy_of() { # a copy of the project, to change without touching this one
  mkdir -p "$work/$1"
  tar -C "$root" --exclude=node_modules --exclude=.git --exclude=dist \
    --exclude=coverage --exclude=.pg-test -cf - . | tar -C "$work/$1" -xf -
}
deploy() { bash "$work/$1/scripts/paylink.sh" deploy "$1"; }

copy_of good-1
copy_of broken
copy_of good-2
# The broken version builds, but its API stops as soon as it starts.
sed -i 's|^CMD .*|CMD ["node", "-e", "process.exit(1)"]|' "$work/broken/api/Dockerfile"

echo "1. A first broken deploy has nothing to go back to: it fails and says so"
if deploy broken; then code=0; else code=$?; fi
check "the deploy fails" "$([ "$code" -ne 0 ] && echo yes)" yes
check "nothing counts as deployed" "$(current)" none

echo "2. A good version"
deploy good-1
check "it is the current version" "$(current)" good-1
check "its own image runs" "$(image)" paylink-api:good-1
check "healthy" "$(healthy)" yes
sql "CREATE TABLE rehearsal_marker (note text); INSERT INTO rehearsal_marker VALUES ('paid before');" >/dev/null

echo "3. A broken version is rolled back by itself"
if deploy broken; then code=0; else code=$?; fi
check "the deploy step fails, so the pipeline is red" "$([ "$code" -ne 0 ] && echo yes)" yes
check "the last good version is current" "$(current)" good-1
check "the last good image runs" "$(image)" paylink-api:good-1
check "healthy again" "$(healthy)" yes
check "the data is still there" "$(sql 'SELECT note FROM rehearsal_marker')" "paid before"

echo "4. The next good version"
deploy good-2
check "it is the current version" "$(current)" good-2
check "a backup was taken before it" "$([ -s "$PAYLINK_HOME/releases/good-2/before.sql.gz" ] && echo yes)" yes
check "the backup holds the data" "$(gunzip -c "$PAYLINK_HOME/releases/good-2/before.sql.gz" | grep -c 'paid before')" 1

echo "5. A rollback by hand, without naming a version"
bash "$work/good-2/scripts/paylink.sh" rollback
check "the version before it is current" "$(current)" good-1
check "its image runs" "$(image)" paylink-api:good-1
check "healthy" "$(healthy)" yes
check "the data is still there" "$(sql 'SELECT note FROM rehearsal_marker')" "paid before"

check "the version we left is not offered again" "$(cat "$PAYLINK_HOME/history")" good-1

if bash "$work/good-2/scripts/paylink.sh" rollback; then code=0; else code=$?; fi
check "a second rollback does not go forward again" "$([ "$code" -ne 0 ] && echo yes)" yes
check "still the oldest version" "$(current)" good-1

echo "6. Versions that cannot be rolled back to are refused"
if bash "$work/good-2/scripts/paylink.sh" rollback never-deployed; then code=0; else code=$?; fi
check "an unknown version" "$([ "$code" -ne 0 ] && echo yes)" yes
if bash "$work/good-2/scripts/paylink.sh" rollback broken; then code=0; else code=$?; fi
check "a version that never worked" "$([ "$code" -ne 0 ] && echo yes)" yes
check "still the same version" "$(current)" good-1

if [ "$failed" -ne 0 ]; then
  echo "REHEARSAL FAILED"
  exit 1
fi
echo "REHEARSAL PASSED"
