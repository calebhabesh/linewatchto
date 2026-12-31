#!/usr/bin/env bash
# Decides whether the nightly browser sweep can skip a commit it already passed.
#
# Usage: ci-already-swept.sh SHA   (needs GH_TOKEN and GITHUB_REPOSITORY)
#
# Prints reason=<text> and skip=<true to skip the sweep, or empty>.
#
# Only a sweep whose browser jobs ran and passed counts: a skipped sweep also ends in success, and must
# not vouch for the next one. It counts for MAX_AGE_DAYS, so a quiet main is still swept about weekly.
# That catches tests that depend on the date, and keeps main's node_modules cache, which GitHub drops
# after 7 unused days. A failed GitHub request runs the sweep.
set -uo pipefail

SHA="${1:?commit SHA is required}"
REPO="${GITHUB_REPOSITORY:?GITHUB_REPOSITORY is required}"
MAX_AGE_DAYS=5

result() {
  printf 'reason=%s\nskip=%s\n' "$1" "${2-}"
  exit 0
}

[[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || result 'there is no readable commit'
since="$(date -u -d "$MAX_AGE_DAYS days ago" +%Y-%m-%dT%H:%M:%SZ)"

runs="$(gh api "repos/$REPO/actions/workflows/browser-sweep.yml/runs?head_sha=$SHA&status=success&per_page=20" 2>/dev/null |
  jq -r --arg sha "$SHA" --arg since "$since" \
    '.workflow_runs[] | select(.head_sha == $sha and .conclusion == "success" and .created_at >= $since) | .id' 2>/dev/null)" ||
  result 'could not read earlier sweeps'

for run in $runs; do
  passed="$(gh api "repos/$REPO/actions/runs/$run/jobs?per_page=100" 2>/dev/null |
    jq -r '[.jobs[] | select(.name | startswith("Browser specs ("))] | length > 0 and all(.conclusion == "success")' 2>/dev/null)"
  [[ "$passed" == true ]] && result "sweep $run already passed this commit" true
done
result "no sweep passed this commit in the last $MAX_AGE_DAYS days"
