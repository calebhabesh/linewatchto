#!/usr/bin/env bash
# Tests for .github/scripts/ci-already-tested.sh against a fake GitHub API.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
TEST_TMP="$(mktemp -d)"
trap 'rm -rf "$TEST_TMP"' EXIT
FAILURES=0

sha() { printf "$1%.0s" {1..40}; }
MAIN="$(sha a)"
BEFORE="$(sha b)"
HEAD_SHA="$(sha c)"
TREE="$(sha d)"

# `gh api repos/owner/app/PATH` prints the file named after PATH, or fails when there is none.
mkdir -p "$TEST_TMP/bin"
cat > "$TEST_TMP/bin/gh" <<'GH'
#!/usr/bin/env bash
path="${2#repos/owner/app/}"
file="$FAKE_API/$(printf '%s' "${path%%\?*}" | tr '/' '_')"
[[ -f "$file" ]] || exit 1
cat "$file"
GH
chmod +x "$TEST_TMP/bin/gh"

# api PATH JSON
api() { printf '%s' "$2" > "$FAKE_API/$(printf '%s' "$1" | tr '/' '_')"; }

pulls() {
  jq -n --arg head "$HEAD_SHA" --arg merge "${2:-$MAIN}" --arg base "${3:-main}" --argjson merged "$1" \
    '[{number: 7, merged_at: $merged, merge_commit_sha: $merge, head: {sha: $head}, base: {ref: $base, repo: {full_name: "owner/app"}}}]'
}

# runs CONCLUSION...: one CI run each, newest last, with ids 101, 102...
runs() {
  local number=100 all='[]' conclusion
  for conclusion in "$@"; do
    number=$((number + 1))
    all="$(jq -n --argjson all "$all" --argjson number "$number" --arg conclusion "$conclusion" --arg head "$HEAD_SHA" \
      '$all + [{id: $number, run_number: $number, head_sha: $head, event: "pull_request", status: "completed", conclusion: $conclusion}]')"
  done
  jq -n --argjson all "$all" '{workflow_runs: ($all | reverse)}'
}

jobs() { jq -n --arg backend "$1" --arg frontend "$2" '{jobs: [{name: "Backend", conclusion: $backend}, {name: "Frontend", conclusion: $frontend}, {name: "Publish production images", conclusion: "skipped"}]}'; }

# A merged, up-to-date pull request whose CI passed.
passing() {
  FAKE_API="$(mktemp -d "$TEST_TMP/api.XXXX")"
  export FAKE_API
  api "commits/$MAIN/pulls" "$(pulls '"2026-12-03T10:32:21Z"')"
  api "git/commits/$MAIN" "{\"tree\":{\"sha\":\"$TREE\"}}"
  api "git/commits/$HEAD_SHA" "{\"tree\":{\"sha\":\"$TREE\"}}"
  api "compare/$BEFORE...$HEAD_SHA" '{"behind_by":0}'
  api actions/workflows/ci.yml/runs "$(runs success)"
  api actions/runs/101/jobs "$(jobs success success)"
}

# check NAME EXPECTED [PREVIOUS_MAIN]
check() {
  local output status=0
  output="$(PATH="$TEST_TMP/bin:$PATH" GITHUB_REPOSITORY=owner/app CI_ALREADY_TESTED_RETRY_SECONDS=0 \
    bash "$ROOT_DIR/.github/scripts/ci-already-tested.sh" "$MAIN" "${3:-$BEFORE}" 2>&1)" || status=$?
  if [[ "$status" -eq 0 && "$output" == "$2"* ]]; then
    printf 'ok   %s\n' "$1"
  else
    printf 'FAIL %s\n  expected: %s\n  got (exit %s): %s\n' "$1" "$2" "$status" "$output"
    FAILURES=$((FAILURES + 1))
  fi
}

passing
check "skips the tests a merged pull request already passed" \
  $'run=101\nreason=pull request #7 already passed CI with exactly these files\nskip=true'

passing; api "commits/$MAIN/pulls" '[]'
check "tests a direct push" $'run=\nreason=the commit did not come from a merged pull request\nskip='

# message TEXT: the pushed commit's message, for a direct push.
message() {
  passing; api "commits/$MAIN/pulls" '[]'
  api "git/commits/$MAIN" "$(jq -n --arg tree "$TREE" --arg message "$1" '{tree: {sha: $tree}, message: $message}')"
}
skipped=$'run=\nreason=the pushed commit asked to skip them with a [skip tests] line\nskip=true'
message $'Fix the outage\n\n[skip tests]\n'
check "skips the tests when the commit asks on a line of its own" "$skipped"
message $'Fix the outage\n\n  [Skip Tests] \n\nCo-authored-by: someone'
check "reads the request in any case, with spaces around it" "$skipped"
message $'Add the [skip tests] lane\n\nA line reading [skip tests] skips the tests.'
check "tests a commit that only mentions the request" $'run=\nreason=the commit did not come from a merged pull request\nskip='
message $'Fix the outage\n\n[skip tests] please'
check "tests a request line with more on it" $'run=\nreason=the commit did not come from a merged pull request\nskip='
passing; api "commits/$MAIN/pulls" "$(pulls null)"
check "tests a commit whose pull request is still open" $'run=\nreason=the commit did not come from'
passing; api "commits/$MAIN/pulls" "$(pulls '"2026-12-03T10:32:21Z"' "$(sha e)")"
check "tests a commit that is only part of a merged pull request" $'run=\nreason=the commit did not come from'
passing; api "commits/$MAIN/pulls" "$(pulls '"2026-12-03T10:32:21Z"' "$MAIN" release)"
check "tests a pull request merged into another branch" $'run=\nreason=the commit did not come from'

passing; api "git/commits/$HEAD_SHA" "{\"tree\":{\"sha\":\"$(sha e)\"}}"
check "tests files that differ from the pull request" $'run=\nreason=main has different files'
passing; api "compare/$BEFORE...$HEAD_SHA" '{"behind_by":2}'
check "tests a pull request that was behind main" $'run=\nreason=pull request #7 was not up to date'

passing; api actions/workflows/ci.yml/runs "$(runs success failure)"
check "uses the pull request's latest CI run" $'run=\nreason=pull request #7 has no passing CI run'
passing; api actions/workflows/ci.yml/runs "$(runs failure success)"; api actions/runs/102/jobs "$(jobs success success)"
check "accepts a pass after an earlier failure" $'run=102\n'
passing; api actions/workflows/ci.yml/runs '{"workflow_runs":[]}'
check "tests a pull request merged without CI" $'run=\nreason=pull request #7 has no passing CI run'
passing; api actions/runs/101/jobs "$(jobs success skipped)"
check "does not count a skipped job as a pass" $'run=\nreason=Backend and Frontend did not both pass'

for path in "commits/$MAIN/pulls" "git/commits/$MAIN" "git/commits/$HEAD_SHA" "compare/$BEFORE...$HEAD_SHA" \
  actions/workflows/ci.yml/runs actions/runs/101/jobs; do
  passing; mv "$FAKE_API/$(printf '%s' "$path" | tr '/' '_')" "$FAKE_API/unavailable"
  check "tests when GitHub cannot answer ${path%%/*}" $'run=\nreason='
  passing; api "$path" 'not json'
  check "tests when GitHub answers ${path%%/*} with nonsense" $'run=\nreason='
done
passing
check "tests the first push to a branch" $'run=\nreason=the push has no readable commit range' "$(sha 0)"

[[ "$FAILURES" -eq 0 ]] || { printf '%s already-tested test(s) failed\n' "$FAILURES"; exit 1; }
printf 'All already-tested tests passed\n'
