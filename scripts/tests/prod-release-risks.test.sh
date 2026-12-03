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

# The rules name real paths; a moved file would silently stop asking.
while read -r path; do
  [[ -n "$(git -C "$ROOT_DIR" ls-files -- "$path")" ]] || check "rule path exists: $path" present missing
done < <(grep -oE "(\\\$JAVA|frontend|backend/src/main/resources)/[A-Za-z0-9_./-]+\*?" "$ROOT_DIR/scripts/prod-release-risks.sh" |
    sed "s#\$JAVA#$JAVA#" | sort -u)

[[ "$FAILURES" -eq 0 ]] || { printf '%s release risk test(s) failed\n' "$FAILURES"; exit 1; }
printf 'All release risk tests passed\n'
