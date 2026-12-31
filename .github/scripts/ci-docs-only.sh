#!/usr/bin/env bash
# Decides whether a change is only Markdown, so CI can skip Backend and Frontend for it.
#
# Usage: ci-docs-only.sh BASE HEAD_SHA   (needs GH_TOKEN and GITHUB_REPOSITORY)
# BASE is a SHA, or the branch a pull request merges into.
#
# Prints reason=<text> and skip=<true to skip the tests, or empty>.
#
# It runs the tests that read Markdown itself. A failure leaves skip empty, so the full jobs run and
# fail on the same test: GitHub counts a skipped required job as a pass, so a red check has to come from
# one that ran. Other files under docs/ (images, data) are not Markdown and run everything.
# A failed GitHub request, or a change too large to list, also runs everything.
set -uo pipefail

BASE="${1:?base SHA or branch is required}"
HEAD="${2:?head SHA is required}"
REPO="${GITHUB_REPOSITORY:?GITHUB_REPOSITORY is required}"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

# Every test that reads a Markdown file. They use only Node built-ins, so nothing is installed first.
MARKDOWN_TESTS=(
  scripts/tests/agent-docs.test.mjs
  frontend/tests/caddy-cache-headers.test.mjs
  frontend/tests/station-connection-credits.test.mjs
)

result() {
  printf 'reason=%s\nskip=%s\n' "$1" "${2-}"
  exit 0
}

[[ "$BASE" =~ ^[0-9A-Za-z._/-]+$ && ! "$BASE" =~ ^0+$ && "$HEAD" =~ ^[0-9a-f]{40}$ && ! "$HEAD" =~ ^0+$ ]] ||
  result 'the change has no readable commit range'

# GitHub lists at most 300 files. A file renamed to .md counts as the code it was.
files="$(gh api "repos/$REPO/compare/$BASE...$HEAD" 2>/dev/null |
  jq -er '.files | select(length > 0 and length < 300) | .[] | .filename, (.previous_filename // empty)' 2>/dev/null)" ||
  result 'could not list the changed files'
grep -qvE '\.md$' <<< "$files" && result 'files other than Markdown changed'

if [[ -n "${CI_DOCS_ONLY_CHECK-}" ]]; then
  "$CI_DOCS_ONLY_CHECK" >&2 || result 'a test that reads Markdown failed'
else
  (cd "$ROOT_DIR" && node --test "${MARKDOWN_TESTS[@]}") >&2 || result 'a test that reads Markdown failed'
fi

result 'only Markdown changed, and the tests that read it passed' true
