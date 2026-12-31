#!/usr/bin/env bash
# Tests for .github/scripts/ci-already-tested.sh, ci-docs-only.sh and ci-already-swept.sh against a fake GitHub API.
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

# Markdown-only changes. The tests that read Markdown are replaced by a command that passes or fails.
export CI_DOCS_ONLY_CHECK=true

# changed FILE...: GitHub's comparison, for the pull request and for the push. "old>new" is a rename.
changed() {
  local files
  files="$(printf '%s\n' "$@" | jq -R 'split(">") | if length == 2 then {filename: .[1], previous_filename: .[0]} else {filename: .[0]} end' | jq -s .)"
  api "compare/main...$HEAD_SHA" "$(jq -n --argjson files "$files" '{behind_by: 3, files: $files}')"
  api "compare/$BEFORE...$MAIN" "$(jq -n --argjson files "$files" '{behind_by: 0, files: $files}')"
}

# check_docs NAME EXPECTED [BASE]: what the pull request's own run decides.
check_docs() {
  local output status=0
  output="$(PATH="$TEST_TMP/bin:$PATH" GITHUB_REPOSITORY=owner/app \
    bash "$ROOT_DIR/.github/scripts/ci-docs-only.sh" "${3:-main}" "$HEAD_SHA" 2>&1)" || status=$?
  if [[ "$status" -eq 0 && "$output" == "$2" ]]; then
    printf 'ok   %s\n' "$1"
  else
    printf 'FAIL %s\n  expected: %s\n  got (exit %s): %s\n' "$1" "$2" "$status" "$output"
    FAILURES=$((FAILURES + 1))
  fi
}

docs_skipped=$'reason=only Markdown changed, and the tests that read it passed\nskip=true'
docs_other=$'reason=files other than Markdown changed\nskip='
docs_unknown=$'reason=could not list the changed files\nskip='
passing; changed docs/plan.md AGENTS.md
check_docs "skips a pull request that changes only Markdown" "$docs_skipped"
CI_DOCS_ONLY_CHECK=false check_docs "tests a pull request whose Markdown fails its tests" $'reason=a test that reads Markdown failed\nskip='
passing; changed docs/plan.md frontend/src/app/page.tsx
check_docs "tests a pull request with code beside its Markdown" "$docs_other"
passing; changed docs/data/stations.csv
check_docs "tests data under docs" "$docs_other"
passing; changed "scripts/deploy.sh>docs/deploy.md"
check_docs "tests code renamed to Markdown" "$docs_other"
passing; changed docs/plan.md.sh
check_docs "tests a name that only contains .md" "$docs_other"
passing; mapfile -t many < <(printf 'docs/%s.md\n' {1..300}); changed "${many[@]}"
check_docs "tests a change too large for GitHub to list" "$docs_unknown"
passing; api "compare/main...$HEAD_SHA" '{"behind_by":0,"files":[]}'
check_docs "tests a pull request with no files" "$docs_unknown"
passing
check_docs "tests when GitHub cannot list the files" "$docs_unknown"
check_docs "tests a change with no base" $'reason=the change has no readable commit range\nskip=' "$(sha 0)"

# merged_docs MAIN_CONCLUSION...: a Markdown pull request, its tests skipped, merged onto a main with these push runs.
merged_docs() {
  local previous
  passing; changed docs/plan.md
  api actions/runs/101/jobs "$(jobs skipped skipped)"
  previous="$(runs "$@" | jq --arg before "$BEFORE" '[.workflow_runs[] | .id += 100 | .head_sha = $before | .event = "push"]')"
  api actions/workflows/ci.yml/runs "$(runs success | jq --argjson previous "$previous" '.workflow_runs += $previous')"
}
merged_docs success
check "skips merged Markdown when main had passed" $'run=201\nreason=only Markdown changed since bbbbbbbbbbbb, which passed CI\nskip=true'
merged_docs success failure
check "tests merged Markdown when main had failed" $'run=\nreason=Backend and Frontend did not both pass'
merged_docs
check "tests merged Markdown when main had no finished run" $'run=\nreason=Backend and Frontend did not both pass'
merged_docs success
CI_DOCS_ONLY_CHECK=false check "tests merged Markdown that fails its tests" $'run=\nreason=Backend and Frontend did not both pass'
merged_docs success; changed docs/plan.md Caddyfile
check "tests merged Markdown with another file beside it" $'run=\nreason=Backend and Frontend did not both pass'
merged_docs success; api "compare/$BEFORE...$MAIN" '{"behind_by":1,"files":[{"filename":"docs/plan.md"}]}'
check "tests Markdown pushed over a rewritten main" $'run=\nreason=Backend and Frontend did not both pass'

# check_affected NAME SKIP_BACKEND SKIP_BROWSER: the jobs a pull request leaves out.
check_affected() {
  local output
  output="$(PATH="$TEST_TMP/bin:$PATH" GITHUB_REPOSITORY=owner/app \
    bash "$ROOT_DIR/.github/scripts/ci-affected-jobs.sh" main "$HEAD_SHA" 2>&1)"
  if [[ "$output" == "skip_backend=$2"$'\n'"skip_browser=$3" ]]; then
    printf 'ok   %s\n' "$1"
  else
    printf 'FAIL %s\n  got: %s\n' "$1" "$output"
    FAILURES=$((FAILURES + 1))
  fi
}
passing; changed backend/src/main/java/App.java docs/plan.md
check_affected "a backend change leaves out the browser suites" '' true
passing; changed frontend/src/app/page.tsx
check_affected "a frontend change leaves out the backend tests" true ''
passing; changed frontend/src/app/page.tsx backend/pom.xml
check_affected "a change to both runs both" '' ''
passing; changed scripts/prod-deploy.sh docker-compose.prod.yml .github/workflows/browser-sweep.yml
check_affected "an operations change leaves out both" true true
for path in .github/workflows/ci.yml .github/actions/setup-frontend/action.yml .github/scripts/ci-docs-only.sh newthing/file.txt package.json; do
  passing; changed "$path"
  check_affected "a change to $path runs both" '' ''
done
passing; changed "frontend/src/a.ts>docs/a.ts"
check_affected "a file moved out of frontend still counts as frontend" true ''
passing; changed "${many[@]}"
check_affected "a change too large to list runs both" '' ''
passing
check_affected "a failed request runs both" '' ''

# A Markdown change must run every test that reads Markdown.
while read -r file; do
  if grep -qF "  $file" "$ROOT_DIR/.github/scripts/ci-docs-only.sh"; then
    printf 'ok   a Markdown change runs %s\n' "$file"
  else
    printf 'FAIL %s reads a Markdown file; add it to MARKDOWN_TESTS in ci-docs-only.sh\n' "$file"
    FAILURES=$((FAILURES + 1))
  fi
done < <(cd "$ROOT_DIR" && grep -lE "\.md[\"'\`]" scripts/tests/*.test.mjs frontend/tests/*.test.mjs)

# Those tests run before anything is installed. A package import would fail them there, and every Markdown
# change would run everything, unnoticed: this refuses any import that is not a Node built-in or a file.
mapfile -t markdown_tests < <(sed -n '/^MARKDOWN_TESTS=(/,/^)/{s/^  //p}' "$ROOT_DIR/.github/scripts/ci-docs-only.sh")
no_packages='data:text/javascript,import{registerHooks}from"node:module";registerHooks({resolve(s,c,n){if(/^(node:|[./]|file:|data:)/.test(s))return n(s,c);throw new Error("needs a package: "+s)}})'
if [[ "${#markdown_tests[@]}" -gt 0 ]] &&
  output="$(cd "$ROOT_DIR" && node --import "$no_packages" --test "${markdown_tests[@]}" 2>&1)"; then
  printf 'ok   the tests that read Markdown need no installed package\n'
else
  printf 'FAIL the tests that read Markdown must pass without node_modules:\n%s\n' "$(tail -40 <<< "${output-}")"
  FAILURES=$((FAILURES + 1))
fi
# The nightly sweep. sweep CONCLUSION AGE_DAYS JOB_CONCLUSION: one earlier sweep of this commit.
sweep() {
  FAKE_API="$(mktemp -d "$TEST_TMP/api.XXXX")"
  export FAKE_API
  api actions/workflows/browser-sweep.yml/runs "$(jq -n --arg sha "$MAIN" --arg conclusion "$1" \
    --arg created "$(date -u -d "$2 days ago" +%Y-%m-%dT%H:%M:%SZ)" \
    '{workflow_runs: [{id: 301, head_sha: $sha, conclusion: $conclusion, created_at: $created}]}')"
  api actions/runs/301/jobs "$(jq -n --arg conclusion "$3" \
    '{jobs: [{name: "Check whether this commit was swept", conclusion: "success"}, {name: "Browser specs (1 of 8)", conclusion: "success"}, {name: "Browser specs (2 of 8)", conclusion: $conclusion}]}')"
}

# check_sweep NAME EXPECTED_SKIP
check_sweep() {
  local output
  output="$(PATH="$TEST_TMP/bin:$PATH" GITHUB_REPOSITORY=owner/app bash "$ROOT_DIR/.github/scripts/ci-already-swept.sh" "$MAIN" 2>&1)"
  if [[ "$(sed -n 's/^skip=//p' <<< "$output")" == "$2" && "$output" == reason=* ]]; then
    printf 'ok   %s\n' "$1"
  else
    printf 'FAIL %s\n  got: %s\n' "$1" "$output"
    FAILURES=$((FAILURES + 1))
  fi
}

sweep success 1 success; check_sweep "skips a commit last night's sweep passed" true
sweep success 6 success; check_sweep "sweeps a commit whose last sweep is old" ''
sweep failure 1 failure; check_sweep "sweeps a commit whose sweep failed" ''
sweep success 1 skipped; check_sweep "does not count a skipped sweep" ''
api actions/runs/301/jobs '{"jobs":[{"name":"Check whether this commit was swept","conclusion":"success"}]}'
check_sweep "does not count a sweep with no browser jobs" ''
rm "$FAKE_API/actions_runs_301_jobs"; check_sweep "sweeps when GitHub cannot list the jobs" ''
rm "$FAKE_API/actions_workflows_browser-sweep.yml_runs"; check_sweep "sweeps when GitHub cannot list the sweeps" ''

[[ "$FAILURES" -eq 0 ]] || { printf '%s already-tested test(s) failed\n' "$FAILURES"; exit 1; }
printf 'All already-tested tests passed\n'
