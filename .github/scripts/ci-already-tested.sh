#!/usr/bin/env bash
# Finds the pull request CI run that already tested a commit pushed to main.
#
# Usage: ci-already-tested.sh PUSHED_SHA PREVIOUS_MAIN_SHA   (needs GH_TOKEN and GITHUB_REPOSITORY)
#
# Prints run=<run id, or empty to run the tests> and reason=<text>. A run counts only when:
#   - the commit is a merged pull request into main,
#   - the pull request's head has exactly the files main has now,
#   - that head already contained the previous main, so what CI tested is what was merged, and
#   - its latest CI run passed, with Backend and Frontend both run and green.
# Anything else, a failed GitHub request included, prints an empty run: the tests then run on main.
set -uo pipefail

SHA="${1:?pushed SHA is required}"
BEFORE="${2:?previous main SHA is required}"
REPO="${GITHUB_REPOSITORY:?GITHUB_REPOSITORY is required}"
ATTEMPTS="${CI_ALREADY_TESTED_ATTEMPTS:-3}"
RETRY_SECONDS="${CI_ALREADY_TESTED_RETRY_SECONDS:-5}"

result() {
  printf 'run=%s\nreason=%s\n' "$1" "$2"
  exit 0
}

# get PATH JQ_FILTER: one value from the GitHub API; fails when it cannot be read.
get() { gh api "repos/$REPO/$1" 2>/dev/null | jq -er "$2" 2>/dev/null; }

for sha in "$SHA" "$BEFORE"; do
  [[ "$sha" =~ ^[0-9a-f]{40}$ && ! "$sha" =~ ^0+$ ]] || result '' 'the push has no readable commit range'
done

# GitHub can take a moment to link a fresh merge to its pull request.
pull=""
for ((attempt = 1; attempt <= ATTEMPTS; attempt++)); do
  pull="$(get "commits/$SHA/pulls" "[.[] | select(.merged_at != null and .base.ref == \"main\"
    and .base.repo.full_name == \"$REPO\" and .merge_commit_sha == \"$SHA\")][0] | \"\(.number) \(.head.sha)\"")" || pull=""
  [[ "$pull" =~ ^[0-9]+\ [0-9a-f]{40}$ ]] && break
  pull=""
  ((attempt == ATTEMPTS)) || sleep "$RETRY_SECONDS"
done
[[ -n "$pull" ]] || result '' 'the commit did not come from a merged pull request'
number="${pull% *}"
head="${pull#* }"

main_tree="$(get "git/commits/$SHA" .tree.sha)" || result '' "could not read the commit's files"
head_tree="$(get "git/commits/$head" .tree.sha)" || result '' "could not read the files of pull request #$number"
[[ "$main_tree" =~ ^[0-9a-f]{40}$ && "$main_tree" == "$head_tree" ]] ||
  result '' "main has different files from pull request #$number"

behind="$(get "compare/$BEFORE...$head" .behind_by)" || result '' "could not compare pull request #$number with main"
[[ "$behind" == 0 ]] || result '' "pull request #$number was not up to date with main"

run="$(get "actions/workflows/ci.yml/runs?head_sha=$head&event=pull_request&per_page=100" \
  "[.workflow_runs[] | select(.head_sha == \"$head\" and .event == \"pull_request\")]
  | max_by(.run_number) | select(.status == \"completed\" and .conclusion == \"success\") | .id")" ||
  result '' "pull request #$number has no passing CI run"
[[ "$run" =~ ^[0-9]+$ ]] || result '' "pull request #$number has no passing CI run"

# A run also succeeds when its jobs were skipped, so both must have passed.
get "actions/runs/$run/jobs?filter=latest&per_page=100" \
  '[.jobs[] | select((.name == "Backend" or .name == "Frontend") and .conclusion == "success") | .name]
  | unique | select(length == 2)' > /dev/null ||
  result '' "Backend and Frontend did not both pass for pull request #$number"

result "$run" "pull request #$number already passed CI with exactly these files"
