#!/usr/bin/env bash
# Deploys PayLink on this machine, by hand or from the pipeline (both use
# this script, so they cannot drift apart). See docs/deployment.md.
#
#   scripts/paylink.sh deploy [version]    build this folder and run it
#   scripts/paylink.sh rollback [version]  run an earlier version again
#   scripts/paylink.sh status              what runs, and what came before
#
# A version counts as deployed only when its own containers are healthy.
# If they are not, the version that worked before is started again and the
# command fails. The database volume is never deleted.
#
# PAYLINK_HOME (default ~/.paylink) keeps:
#   .env                     the settings and secrets of this machine
#   current                  the version that runs
#   history                  every version that worked, oldest first
#   releases/<version>/      its docker-compose.yml, and a database backup
#                            taken before it was deployed
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
home=${PAYLINK_HOME:-$HOME/.paylink}
project=${PAYLINK_PROJECT:-paylink}
timeout=${HEALTH_TIMEOUT:-120}
url=${PAYLINK_URL:-http://localhost:3000}
keep=5

say() { echo "[paylink] $*"; }
die() {
  say "ERROR: $*" >&2
  exit 1
}

compose() { # compose <version> <arguments for docker compose>
  local version=$1
  shift
  PAYLINK_VERSION=$version docker compose -p "$project" --env-file "$home/.env" \
    -f "$home/releases/$version/docker-compose.yml" "$@"
}

current() { cat "$home/current" 2>/dev/null || true; }

# The version that worked just before the given one; empty if there is none.
earlier_than() {
  awk -v version="$1" '$0 == version { print before; exit } { before = $0 }' "$home/history"
}

# Starts a version that is already built, and checks that it is the one that
# answers: its own image, /health with the database, and the web page.
start() {
  local version=$1 image
  compose "$version" up -d --no-build --remove-orphans --wait --wait-timeout "$timeout" || return 1
  image=$(docker inspect -f '{{.Config.Image}}' "$project-api-1") || return 1
  [ "$image" = "paylink-api:$version" ] || {
    say "the API runs $image, not paylink-api:$version"
    return 1
  }
  curl -fsS --max-time 10 "$url/health" | grep -q '"database":"up"' || {
    say "$url/health does not say the database is up"
    return 1
  }
  curl -fsS --max-time 10 -o /dev/null "$url/" || return 1
}

# The last versions that worked stay ready for a rollback; older ones go.
tidy() {
  local old
  for old in $(ls -1 "$home/releases"); do
    if ! tail -n "$keep" "$home/history" | grep -qxF "$old"; then
      docker image rm "paylink-api:$old" "paylink-mock-billers:$old" >/dev/null 2>&1 || true
      rm -rf "${home:?}/releases/$old"
    fi
  done
}

remember() { # this version works: it is the current one, and the newest in history
  local version=$1
  echo "$version" >"$home/current"
  { grep -vxF "$version" "$home/history" || true; } >"$home/history.new"
  echo "$version" >>"$home/history.new"
  mv "$home/history.new" "$home/history"
}

backup() { # the database as it is now, if it runs
  local file=$1 db="$project-db-1"
  if [ "$(docker inspect -f '{{.State.Running}}' "$db" 2>/dev/null)" != "true" ]; then
    say "no database is running yet, so there is nothing to back up"
    return
  fi
  docker exec "$db" sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' | gzip >"$file"
  say "database saved in $file"
}

deploy() {
  local version=${1:-} before
  [ -n "$version" ] || version=$(git -C "$root" rev-parse --short=12 HEAD)
  [[ $version =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$ ]] || die "'$version' is not a valid version name"
  before=$(current)
  [ "$before" != "$version" ] || before=$(earlier_than "$version")
  mkdir -p "$home/releases/$version"
  cp "$root/docker-compose.yml" "$home/releases/$version/docker-compose.yml"

  say "building $version"
  PAYLINK_VERSION=$version docker compose -p "$project" --env-file "$home/.env" \
    -f "$root/docker-compose.yml" build
  backup "$home/releases/$version/before.sql.gz"

  say "starting $version (it has $timeout s to become healthy)"
  if start "$version"; then
    remember "$version"
    tidy
    say "DEPLOYED $version: $url"
    return
  fi

  say "$version is not healthy. The API's last lines:"
  compose "$version" logs --no-color --tail 40 api || true
  if [ -z "$before" ]; then
    compose "$version" stop api || true
    die "$version failed, and there is no earlier version to go back to"
  fi
  say "going back to $before"
  start "$before" || die "$version failed, and $before does not start either. See docs/deployment.md"
  die "$version failed. ROLLED BACK to $before, which is healthy"
}

rollback() {
  local now version=${1:-}
  now=$(current)
  if [ -z "$version" ]; then
    version=$(earlier_than "$now")
    [ -n "$version" ] || die "there is no earlier version to go back to"
  fi
  grep -qxF "$version" "$home/history" || die "'$version' never worked here. Versions that did: $(tr '\n' ' ' <"$home/history")"
  [ -f "$home/releases/$version/docker-compose.yml" ] || die "$version is too old: only the last $keep versions are kept"
  say "going back from ${now:-nothing} to $version"
  start "$version" || die "$version does not start. See docs/deployment.md"
  echo "$version" >"$home/current"
  # The versions after it were left for a reason: never offer them again.
  awk -v version="$version" '{ print } $0 == version { exit }' "$home/history" >"$home/history.new"
  mv "$home/history.new" "$home/history"
  say "ROLLED BACK to $version: $url"
}

status() {
  say "current: $(current)"
  say "versions that worked, oldest first: $(tr '\n' ' ' <"$home/history")"
  docker ps --filter "label=com.docker.compose.project=$project" \
    --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}'
}

mkdir -p "$home/releases"
chmod 700 "$home"
touch "$home/.env" "$home/history"
chmod 600 "$home/.env"

# One deploy or rollback at a time.
exec 9>"$home/lock"
case ${1:-} in
  deploy | rollback)
    flock -n 9 || die "another deploy or rollback is running"
    "$1" "${2:-}"
    ;;
  status) status ;;
  *) die "use: paylink.sh deploy [version] | rollback [version] | status" ;;
esac
