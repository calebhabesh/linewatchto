#!/usr/bin/env bash
# Decides which test jobs a pull request cannot affect, so CI can leave them out.
#
# Usage: ci-affected-jobs.sh BASE HEAD_SHA   (needs GH_TOKEN and GITHUB_REPOSITORY)
#
# Prints skip_backend= and skip_browser=, each true to leave those jobs out, or empty to run them.
#
# Both lists name what is known not to matter. Any other path, a new top-level folder included, runs
# the jobs, as does a failed GitHub request or a change too large to list. The Frontend checks job has
# no list here: its tests read files from all over the repository, so it always runs.
set -uo pipefail

BASE="${1:?base branch is required}"
HEAD="${2:?head SHA is required}"
REPO="${GITHUB_REPOSITORY:?GITHUB_REPOSITORY is required}"

# Neither the backend's tests nor the browser suites read these. ci.yml, .github/actions and
# .github/scripts are left out on purpose: a change to how CI runs has to run all of it.
SHARED='^(docs|scripts|services|infra|mobile|\.maestro)/|^[^/]*\.md$|^docker-compose[^/]*\.yml$|^Caddyfile[^/]*$|^\.env\.[^/]*example$|^\.github/(dependabot\.yml|workflows/(browser-sweep|deploy-production)\.yml)$'

result() {
  printf 'skip_backend=%s\nskip_browser=%s\n' "${1-}" "${2-}"
  exit 0
}

[[ "$BASE" =~ ^[0-9A-Za-z._/-]+$ && "$HEAD" =~ ^[0-9a-f]{40}$ ]] || result

# GitHub lists at most 300 files. A renamed file counts under both of its names.
files="$(gh api "repos/$REPO/compare/$BASE...$HEAD" 2>/dev/null |
  jq -er '.files | select(length > 0 and length < 300) | .[] | .filename, (.previous_filename // empty)' 2>/dev/null)" ||
  result

skip_backend=true
skip_browser=true
grep -qvE "$SHARED|^frontend/" <<< "$files" && skip_backend=""
grep -qvE "$SHARED|^backend/" <<< "$files" && skip_browser=""
result "$skip_backend" "$skip_browser"
