#!/usr/bin/env bash
# Says whether a release needs the owner's approval on staging before production.
#
# Usage: prod-release-risks.sh LIVE_BUILD_LABEL RELEASE_SHA
#
# Compares everything between the live release and this one, so a risky commit still counts when a
# later one ships it. Prints risks=<comma-separated, or empty>, then one line per changed file.
# A rollback has no risks: it must not wait. Without a readable live release there is nothing to
# compare; the automatic path has already refused by then, and a manual recovery must not wait.
set -euo pipefail

LIVE_LABEL="${1-}"
SHA="${2:?release SHA is required}"
JAVA=backend/src/main/java/com/calebhabesh/linewatch

[[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || { echo 'Error: release SHA must be a full lowercase Git SHA.' >&2; exit 1; }

live=""
if [[ "$LIVE_LABEL" =~ ^prod-([0-9a-f]{12})$ ]]; then
  live="$(git rev-parse --verify --quiet "${BASH_REMATCH[1]}^{commit}" || true)"
fi
if [[ -z "$live" ]] || git merge-base --is-ancestor "$SHA" "$live"; then
  echo 'risks='
  exit 0
fi

names=()
files=()
check() {
  local name="$1" changed
  shift
  changed="$(git diff --name-only "$live" "$SHA" -- "$@")"
  if [[ -n "$changed" ]]; then
    names+=("$name")
    while read -r file; do files+=("$name: $file"); done <<< "$changed"
  fi
}

check 'database migrations' backend/src/main/resources/db/migration
# The account package also holds saved commutes and stations, which are ordinary features.
check 'sign-in' "$JAVA/account" \
  ":(exclude,glob)$JAVA/account/Saved*" ":(exclude,glob)$JAVA/account/CrossNetwork*" \
  ':(glob)frontend/src/app/auth-*' ':(glob)frontend/src/app/account-*' \
  frontend/src/hooks/useAccountSession.ts
# What push sends is decided in push, saved-commute rule helpers, and the alert, commute,
# ingestion and regional packages. Watch the packages so new alert or matching files cannot slip
# past; exclude only self-contained non-notification areas (alert history UI, arrivals, vehicle
# markers, accessibility outages, GO surface notices, and read-only HTTP facades).
check 'push notifications' "$JAVA/push" \
  "$JAVA/account/SavedCommuteAlertRules.java" \
  "$JAVA/account/SavedCommuteNotificationSchedule.java" \
  "$JAVA/account/SavedCommuteRoutes.java" \
  "$JAVA/account/SavedCommuteTripTimes.java" \
  "$JAVA/ingestion" "$JAVA/commute" \
  "$JAVA/alert" \
  ":(exclude,glob)$JAVA/alert/AlertHistoryController.java" \
  ":(exclude,glob)$JAVA/alert/AlertHistoryResponses.java" \
  ":(exclude,glob)$JAVA/alert/AlertHistoryService.java" \
  ":(exclude,glob)$JAVA/alert/RawAlertPage.java" \
  ":(exclude,glob)$JAVA/alert/RegionalAlertHistoryCopies.java" \
  ":(exclude,glob)$JAVA/alert/TtcPlannedAdvisoryHistory.java" \
  "$JAVA/regional" \
  ":(exclude,glob)$JAVA/regional/RegionalArrivalController.java" \
  ":(exclude,glob)$JAVA/regional/RegionalArrivalFeed.java" \
  ":(exclude,glob)$JAVA/regional/RegionalArrivalRecord.java" \
  ":(exclude,glob)$JAVA/regional/RegionalArrivalResponses.java" \
  ":(exclude,glob)$JAVA/regional/RegionalArrivalService.java" \
  ":(exclude,glob)$JAVA/regional/RegionalScheduledArrivalProvider.java" \
  ":(exclude,glob)$JAVA/regional/RegionalTrainMarker*" \
  ":(exclude,glob)$JAVA/regional/MetrolinxVehiclePositionClient.java" \
  ":(exclude,glob)$JAVA/regional/MetrolinxGoVehiclePositionSnapshots.java" \
  ":(exclude,glob)$JAVA/regional/GoTrainCoachCountFeed.java" \
  ":(exclude,glob)$JAVA/regional/RegionalAccessibilityOutage*" \
  ":(exclude,glob)$JAVA/regional/RegionalSurfaceServiceNotice*" \
  ":(exclude,glob)$JAVA/regional/RegionalCommuteLineNotices.java" \
  ":(exclude,glob)$JAVA/regional/RegionalDashboardService.java" \
  ":(exclude,glob)$JAVA/regional/RegionalTripChangeController.java" \
  ':(glob)frontend/src/app/push-*' \
  frontend/public/push-subscription-check.js frontend/src/hooks/usePushNotificationSettings.ts
check 'service worker' frontend/public/sw.js frontend/src/components/PwaServiceWorkerRegistration.tsx

joined="$(printf '%s, ' "${names[@]}")"
[[ ${#names[@]} -gt 0 ]] || joined=""
printf 'risks=%s\n' "${joined%, }"
[[ ${#files[@]} -eq 0 ]] || printf '%s\n' "${files[@]}"
