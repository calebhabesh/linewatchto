#!/usr/bin/env bash
# Tests for scripts/prod-release-risks.sh against a throwaway Git repository.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
TEST_TMP="$(mktemp -d)"
trap 'rm -rf "$TEST_TMP"' EXIT
REPO="$TEST_TMP/repo"
FAILURES=0
JAVA=backend/src/main/java/com/calebhabesh/linewatch

git_q() { git -C "$REPO" -c user.name=t -c user.email=t@example.com -c commit.gpgsign=false "$@" > /dev/null 2>&1; }

commit() {
  mkdir -p "$REPO/$(dirname "$1")"
  printf 'x\n' >> "$REPO/$1"
  git_q add -A
  git_q commit -qm "$1"
  git -C "$REPO" rev-parse HEAD
}

risks() { (cd "$REPO" && bash "$ROOT_DIR/scripts/prod-release-risks.sh" "$1" "$2" | head -n 1); }
label() { printf 'prod-%s' "${1:0:12}"; }

check() {
  if [[ "$2" == "$3" ]]; then
    printf 'ok   %s\n' "$1"
  else
    printf 'FAIL %s\n  expected: %s\n  got: %s\n' "$1" "$2" "$3"
    FAILURES=$((FAILURES + 1))
  fi
}

mkdir -p "$REPO"
git_q init -q -b main
BASE="$(commit README.md)"
ORDINARY="$(commit frontend/src/components/SystemMap.tsx)"
COMMUTE="$(commit $JAVA/account/SavedCommuteService.java)"
check "ordinary and saved-commute changes deploy on their own" "risks=" "$(risks "$(label "$BASE")" "$COMMUTE")"
MIGRATION="$(commit backend/src/main/resources/db/migration/V1__a.sql)"
check "a migration needs approval" "risks=database migrations" "$(risks "$(label "$COMMUTE")" "$MIGRATION")"
LATER="$(commit frontend/src/components/SystemMap.tsx)"
check "a later ordinary commit still carries the migration" "risks=database migrations" "$(risks "$(label "$ORDINARY")" "$LATER")"
check "a migration that is already live does not count" "risks=" "$(risks "$(label "$MIGRATION")" "$LATER")"
SIGN_IN="$(commit $JAVA/account/GoogleOAuthService.java)"
PUSH="$(commit $JAVA/push/PushConfiguration.java)"
WORKER="$(commit frontend/public/sw.js)"
check "sign-in needs approval" "risks=sign-in" "$(risks "$(label "$LATER")" "$SIGN_IN")"
check "several risks are listed together" "risks=sign-in, push notifications, service worker" "$(risks "$(label "$LATER")" "$WORKER")"
check "push alone" "risks=push notifications" "$(risks "$(label "$SIGN_IN")" "$PUSH")"
check "a rollback never waits" "risks=" "$(risks "$(label "$WORKER")" "$BASE")"
check "a redeploy never waits" "risks=" "$(risks "$(label "$WORKER")" "$WORKER")"
check "a manual recovery with the site down does not wait" "risks=" "$(risks "" "$WORKER")"

# Notification-deciding backend packages (H9): alert, commute, ingestion, regional, and saved-commute rules.
REGIONAL_NORMALIZER="$(commit $JAVA/regional/MetrolinxAlertNormalizer.java)"
check "regional alert normalization needs approval" "risks=push notifications" "$(risks "$(label "$WORKER")" "$REGIONAL_NORMALIZER")"
REGIONAL_NEW_FILE="$(commit $JAVA/regional/FuturePresencePolicy.java)"
check "new file in regional package fails closed and needs approval" "risks=push notifications" "$(risks "$(label "$REGIONAL_NORMALIZER")" "$REGIONAL_NEW_FILE")"
ALERT_DASHBOARD="$(commit $JAVA/alert/AlertDashboardService.java)"
check "TTC alert projection needs approval" "risks=push notifications" "$(risks "$(label "$REGIONAL_NEW_FILE")" "$ALERT_DASHBOARD")"
ALERT_LABELS="$(commit $JAVA/alert/AlertCategoryLabels.java)"
check "alert category labels used by push formatter need approval" "risks=push notifications" "$(risks "$(label "$ALERT_DASHBOARD")" "$ALERT_LABELS")"
COMMUTE_MATCH="$(commit $JAVA/commute/CommuteImpactService.java)"
check "commute impact matching needs approval" "risks=push notifications" "$(risks "$(label "$ALERT_LABELS")" "$COMMUTE_MATCH")"
INGESTION_NORM="$(commit $JAVA/ingestion/TtcAlertNormalizer.java)"
check "TTC alert ingestion needs approval" "risks=push notifications" "$(risks "$(label "$COMMUTE_MATCH")" "$INGESTION_NORM")"
SAVED_RULES="$(commit $JAVA/account/SavedCommuteAlertRules.java)"
check "saved-commute notification rules need approval" "risks=push notifications" "$(risks "$(label "$INGESTION_NORM")" "$SAVED_RULES")"
SAVED_SCHEDULE="$(commit $JAVA/account/SavedCommuteNotificationSchedule.java)"
check "saved-commute notification schedule needs approval" "risks=push notifications" "$(risks "$(label "$SAVED_RULES")" "$SAVED_SCHEDULE")"

# Self-contained non-notification sub-areas deploy on their own.
REGIONAL_ARRIVAL="$(commit $JAVA/regional/RegionalArrivalService.java)"
REGIONAL_MARKER="$(commit $JAVA/regional/RegionalTrainMarkerService.java)"
REGIONAL_ACCESS="$(commit $JAVA/regional/RegionalAccessibilityOutageService.java)"
REGIONAL_SURFACE="$(commit $JAVA/regional/RegionalSurfaceServiceNoticeService.java)"
REGIONAL_DASH="$(commit $JAVA/regional/RegionalDashboardService.java)"
ALERT_HISTORY="$(commit $JAVA/alert/AlertHistoryService.java)"
check "non-notification regional and alert-history files deploy on their own" "risks=" "$(risks "$(label "$SAVED_SCHEDULE")" "$ALERT_HISTORY")"

# The rules name real paths; a moved file would silently stop asking.
while read -r path; do
  [[ -n "$(git -C "$ROOT_DIR" ls-files -- "$path")" ]] || check "rule path exists: $path" present missing
done < <(grep -oE "(\\\$JAVA|frontend|backend/src/main/resources)/[A-Za-z0-9_./-]+\*?" "$ROOT_DIR/scripts/prod-release-risks.sh" |
    sed "s#\$JAVA#$JAVA#" | sort -u)

# Nothing excluded from push notifications may be imported directly by the push package.
excl_checked=0
while read -r excl; do
  while read -r file; do
    excl_checked=$((excl_checked + 1))
    pkg="$(basename "$(dirname "$file")")"
    cls="$(basename "$file" .java)"
    if grep -rq "import com\.calebhabesh\.linewatch\.${pkg}\.${cls};" "$ROOT_DIR/$JAVA/push"; then
      check "push package does not import excluded ${pkg}/${cls}" unimported imported
    fi
  done < <(git -C "$ROOT_DIR" ls-files -- "$excl")
done < <(grep -oE ":\(exclude,glob\)\\\$JAVA/(alert|regional)/[A-Za-z0-9_./-]+\*?" "$ROOT_DIR/scripts/prod-release-risks.sh" |
    sed "s#:(exclude,glob)\$JAVA#$JAVA#" | sort -u)
[[ "$excl_checked" -gt 0 ]] || check "push-exclusion guard inspected real files" ">0" "$excl_checked"

[[ "$FAILURES" -eq 0 ]] || { printf '%s release risk test(s) failed\n' "$FAILURES"; exit 1; }
printf 'All release risk tests passed\n'
