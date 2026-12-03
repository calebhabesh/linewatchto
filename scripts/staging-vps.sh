#!/usr/bin/env bash
# Staging on the production VPS, running the images CI published (docs/staging.md, "Staging on the VPS").
# Run from the staging checkout, never from production's.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=lib/prod-release.sh
source "$ROOT_DIR/scripts/lib/prod-release.sh"

DOCKER_BIN="${DOCKER_BIN:-docker}"
SYSTEMCTL_BIN="${SYSTEMCTL_BIN:-systemctl}"
REGISTRY="ghcr.io/calebhabesh"
# Fixed, so no environment value can point these commands at production's project or volumes.
PROJECT="linewatch-staging-vps"
SLICE="linewatch-staging.slice"
ENV_FILE="$ROOT_DIR/.env.staging"
RELEASE_ENV="$ROOT_DIR/.env.staging-release"
TUNNEL_TOKEN="$ROOT_DIR/secrets/cloudflared-staging-tunnel-token"
WAIT_SECONDS="${LINEWATCH_STAGING_WAIT_SECONDS:-600}"
SMOKE_ATTEMPTS="${LINEWATCH_STAGING_SMOKE_ATTEMPTS:-12}"
SMOKE_DELAY_SECONDS="${LINEWATCH_STAGING_SMOKE_DELAY_SECONDS:-15}"
# The volume is about 1.7 GB with both schedules imported. The data is disposable, so past this limit it starts again empty.
MAX_DATABASE_MB="${LINEWATCH_STAGING_MAX_DATABASE_MB:-5000}"

usage() {
  cat <<'EOF'
Usage: scripts/staging-vps.sh <command>

  deploy <sha> [frontend backend postgres schedule-assets]
                      Start this release, wait for health, smoke-check it, and leave it running.
                      The images are digest references; without them the SHA tags are used.
  rehearse <sha> [...]  The same, then stop staging again unless it was already running.
  start               Start the last release that was deployed here.
  stop                Remove the containers and keep the data, unless the database has outgrown its limit.
  smoke               Smoke-check the running release.
  status              Show the containers, the recorded release and the disk used.
EOF
}

require_staging() {
  [[ -f "$ENV_FILE" ]] || { linewatch_die "missing staging env file: $ENV_FILE"; exit 1; }
  grep -qx 'LINEWATCH_ENVIRONMENT=staging' "$ENV_FILE" ||
    { linewatch_die "$ENV_FILE must set LINEWATCH_ENVIRONMENT=staging"; exit 1; }
  [[ ! -e "$ROOT_DIR/.env.production" ]] ||
    { linewatch_die "this is the production checkout; use the staging one"; exit 1; }
}

# Docker creates an unlimited slice when the unit is missing, which would leave staging uncapped.
require_limits() {
  local memory
  memory="$("$SYSTEMCTL_BIN" show -p MemoryMax --value "$SLICE" 2>/dev/null || true)"
  [[ "$memory" =~ ^[0-9]+$ ]] ||
    { linewatch_die "$SLICE has no memory limit; install infra/systemd/$SLICE first"; exit 1; }
}

compose() {
  local profile=()
  if [[ -f "$TUNNEL_TOKEN" ]]; then
    profile=(--profile tunnel)
  fi
  # The app version and build label only feed the base file's build arguments, which the VPS file drops.
  LINEWATCH_STAGING_ENV_FILE="$ENV_FILE" \
    "$DOCKER_BIN" compose \
      --project-name "$PROJECT" \
      --env-file "$ENV_FILE" \
      --env-file "$RELEASE_ENV" \
      -f "$ROOT_DIR/docker-compose.staging.yml" \
      -f "$ROOT_DIR/docker-compose.staging-vps.yml" \
      "${profile[@]}" \
      "$@"
}

recorded_sha() {
  linewatch_read_release_value "$RELEASE_ENV" LINEWATCH_IMAGE_TAG
}

require_release() {
  [[ -f "$RELEASE_ENV" ]] || { linewatch_die "nothing has been deployed here yet; use deploy"; exit 1; }
}

is_running() {
  [[ -f "$RELEASE_ENV" ]] && [[ -n "$(compose ps --status running --quiet backend 2>/dev/null)" ]]
}

up() {
  if ! compose up -d --no-build --remove-orphans --wait --wait-timeout "$WAIT_SECONDS"; then
    compose ps --all >&2 || true
    compose logs --tail 150 postgres backend frontend schedule-assets caddy >&2 || true
    return 1
  fi
}

# The VPS has no Node, so the check runs inside the frontend container and goes through Caddy.
# A first start has no alerts or schedules yet, hence the retries.
smoke() {
  local sha attempt
  sha="$(recorded_sha)"
  for ((attempt = 1; attempt <= SMOKE_ATTEMPTS; attempt++)); do
    if compose exec -T \
      -e LINEWATCH_DEPLOY_FRONTEND_URL=http://caddy:8080 \
      -e LINEWATCH_DEPLOY_BACKEND_URL=http://caddy:8080 \
      -e LINEWATCH_DEPLOY_EXPECTED_SHA="$sha" \
      frontend node --input-type=module - < "$ROOT_DIR/scripts/smoke-deploy.mjs"; then
      return 0
    fi
    printf 'Smoke check %s of %s failed.\n' "$attempt" "$SMOKE_ATTEMPTS" >&2
    if ((attempt < SMOKE_ATTEMPTS)); then
      sleep "$SMOKE_DELAY_SECONDS"
    fi
  done
  return 1
}

database_mb() {
  compose exec -T postgres sh -c \
    'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "select pg_database_size(current_database()) / 1048576"' \
    2>/dev/null < /dev/null || true
}

# Leaves no containers or logs behind. The images are production's once the release ships, and
# production's deploy prunes any that are not.
shut_down() {
  local size
  size="$(database_mb)"
  if [[ "$size" =~ ^[0-9]+$ ]] && ((size > MAX_DATABASE_MB)); then
    printf 'Staging database is %s MB (limit %s): deleting staging data.\n' "$size" "$MAX_DATABASE_MB"
    compose down --remove-orphans --volumes
  else
    compose down --remove-orphans
  fi
}

deploy() {
  local sha="${1:-}" frontend backend postgres schedule_assets recorded="$RELEASE_ENV"
  linewatch_validate_image_tag "$sha" || exit 1
  case $# in
    1)
      frontend="$(linewatch_image_ref "$REGISTRY" frontend "$sha")"
      backend="$(linewatch_image_ref "$REGISTRY" backend "$sha")"
      postgres="$(linewatch_image_ref "$REGISTRY" postgres "$sha")"
      schedule_assets="$(linewatch_image_ref "$REGISTRY" schedule-assets "$sha")"
      ;;
    5)
      linewatch_validate_pinned_image "$REGISTRY" frontend "$2" || exit 1
      linewatch_validate_pinned_image "$REGISTRY" backend "$3" || exit 1
      linewatch_validate_pinned_image "$REGISTRY" postgres "$4" || exit 1
      linewatch_validate_pinned_image "$REGISTRY" schedule-assets "$5" || exit 1
      frontend="$2" backend="$3" postgres="$4" schedule_assets="$5"
      ;;
    *)
      linewatch_die "deploy takes a SHA, or a SHA and four image digests"
      exit 1
      ;;
  esac

  # Recorded only once its images are here, so a failed download leaves the last release startable.
  RELEASE_ENV="$recorded.candidate"
  (umask 077 && printf '%s\n' \
    "LINEWATCH_IMAGE_TAG=$sha" \
    "LINEWATCH_FRONTEND_IMAGE=$frontend" \
    "LINEWATCH_BACKEND_IMAGE=$backend" \
    "LINEWATCH_POSTGRES_IMAGE=$postgres" \
    "LINEWATCH_SCHEDULE_ASSETS_IMAGE=$schedule_assets" > "$RELEASE_ENV")

  compose config --quiet
  compose pull --quiet postgres backend frontend schedule-assets
  mv -- "$RELEASE_ENV" "$recorded"
  RELEASE_ENV="$recorded"
  up
  smoke
}

command="${1:-}"
shift || true

case "$command" in
  deploy | rehearse | start | stop | smoke | status) require_staging ;;
  -h | --help | help) usage; exit 0 ;;
  *) usage >&2; exit 2 ;;
esac

mkdir -p "$ROOT_DIR/tmp"
if [[ "$command" != smoke && "$command" != status ]]; then
  exec 9> "$ROOT_DIR/tmp/staging-vps.lock"
  flock -n 9 || { linewatch_die "another staging command is running"; exit 1; }
fi

case "$command" in
  deploy)
    require_limits
    deploy "$@"
    printf 'Staging is running release %s.\n' "$1"
    ;;
  rehearse)
    require_limits
    if ! is_running; then
      trap 'shut_down || true' EXIT
    fi
    deploy "$@"
    printf 'Staging rehearsal passed for release %s.\n' "$1"
    ;;
  start)
    require_limits
    require_release
    up
    ;;
  stop)
    require_release
    shut_down
    ;;
  smoke)
    require_release
    smoke
    ;;
  status)
    require_release
    printf 'Recorded release: %s\n' "$(recorded_sha)"
    compose ps --all
    "$DOCKER_BIN" system df -v | grep "^${PROJECT}_" || true
    ;;
esac
