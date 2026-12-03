#!/usr/bin/env bash
set -euo pipefail

SHA="${1:-}"
ROOT_DIR="${2:-/home/ubuntu/apps/linewatchto}"
FRONTEND_IMAGE="${3:-}"
BACKEND_IMAGE="${4:-}"
POSTGRES_IMAGE="${5:-}"
# Optional sixth: releases before plan 16 have no schedule-assets image.
SCHEDULE_ASSETS_IMAGE="${6:-}"
STATUS=""

[[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || { echo 'Expected a full lowercase Git SHA.' >&2; exit 1; }
[[ -d "$ROOT_DIR" ]] || { echo "Missing deployment checkout: $ROOT_DIR" >&2; exit 1; }
if [[ -n "$FRONTEND_IMAGE" || -n "$BACKEND_IMAGE" || -n "$POSTGRES_IMAGE" ]]; then
  for component in frontend backend postgres; do
    key="${component^^}_IMAGE"
    image="${!key}"
    [[ "$image" =~ ^ghcr\.io/calebhabesh/linewatch-${component}@sha256:[0-9a-f]{64}$ ]] || {
      echo "Invalid pinned $component image." >&2
      exit 1
    }
  done
  export LINEWATCH_FRONTEND_IMAGE="$FRONTEND_IMAGE"
  export LINEWATCH_BACKEND_IMAGE="$BACKEND_IMAGE"
  export LINEWATCH_POSTGRES_IMAGE="$POSTGRES_IMAGE"
fi
if [[ -n "$SCHEDULE_ASSETS_IMAGE" ]]; then
  [[ -n "$FRONTEND_IMAGE" && "$SCHEDULE_ASSETS_IMAGE" =~ ^ghcr\.io/calebhabesh/linewatch-schedule-assets@sha256:[0-9a-f]{64}$ ]] || {
    echo 'Invalid pinned schedule-assets image.' >&2
    exit 1
  }
  export LINEWATCH_SCHEDULE_ASSETS_IMAGE="$SCHEDULE_ASSETS_IMAGE"
fi
cd "$ROOT_DIR"
[[ -f .env.production && -f .env.release ]] || { echo 'Production and release env files are required.' >&2; exit 1; }

mkdir -p tmp
exec 9>tmp/prod-release.lock
flock -n 9 || { echo 'Another production release is running.' >&2; exit 1; }

STATUS="$(git status --porcelain --untracked-files=no)" || { echo 'Could not inspect deployment checkout.' >&2; exit 1; }
[[ -z "$STATUS" ]] || { echo 'Deployment checkout has tracked changes.' >&2; exit 1; }
git fetch --no-tags origin main
git cat-file -e "$SHA^{commit}"
git merge-base --is-ancestor "$SHA" FETCH_HEAD || { echo 'Release is not on main.' >&2; exit 1; }

# Run a new release on this server's staging first (docs/staging.md, "Staging on the VPS"). A failure
# stops here, before the backup and before anything in production changes.
STAGING_DIR="$ROOT_DIR-staging"
if [[ ! -f "$STAGING_DIR/.env.staging" || -z "$SCHEDULE_ASSETS_IMAGE" ]] || \
  ! git cat-file -e "$SHA:scripts/staging-vps.sh" 2>/dev/null; then
  echo 'Staging rehearsal skipped: staging is not set up for this release.'
elif [[ -e "$STAGING_DIR/.skip-rehearsal" ]]; then
  echo "Staging rehearsal skipped: $STAGING_DIR/.skip-rehearsal exists."
elif git merge-base --is-ancestor "$SHA" HEAD; then
  echo 'Staging rehearsal skipped: this is the live release or an earlier one.'
else
  git -C "$STAGING_DIR" fetch --no-tags origin main
  # Forced: the staging checkout holds no edits worth keeping, only ignored env and secret files.
  git -C "$STAGING_DIR" checkout --force --detach "$SHA"
  "$STAGING_DIR/scripts/staging-vps.sh" rehearse "$SHA" \
    "$FRONTEND_IMAGE" "$BACKEND_IMAGE" "$POSTGRES_IMAGE" "$SCHEDULE_ASSETS_IMAGE" || {
    echo 'Staging rehearsal failed; production was not changed.' >&2
    exit 1
  }
fi

scripts/prod-backup-postgres.sh
git checkout --detach "$SHA"
scripts/prod-deploy.sh "$SHA"
