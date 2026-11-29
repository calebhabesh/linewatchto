#!/usr/bin/env bash
# Reads every graded GO/UP notice (backend/src/test/resources/regional/notice-reading-cases.json)
# with the live Gemini reader and reports how many readings are correct. Run it before any
# PROMPT_VERSION bump and to compare models or thinking levels, for example:
#   scripts/eval-notice-readings.sh -Dnotice.eval.repeats=3
#   scripts/eval-notice-readings.sh -Dnotice.eval.model=gemini-3.6-flash -Dnotice.eval.thinking=low
#   scripts/eval-notice-readings.sh -Dnotice.eval.closures=true -Dnotice.eval.repeats=2
# The key comes from LINEWATCH_NOTICE_EVAL_KEY, else from .env.local's extraction key; it is never
# printed. Each request counts against that key's Gemini quota (172 cases per repeat, 60 with
# -Dnotice.eval.closures=true). The build runs in a private copy of backend/, so a dev backend
# running from backend/target is left alone.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="${LINEWATCH_NOTICE_EVAL_OUT:-$ROOT_DIR/backend/target/notice-eval}"

if [[ -z "${LINEWATCH_NOTICE_EVAL_KEY:-}" && -f "$ROOT_DIR/.env.local" ]]; then
  LINEWATCH_NOTICE_EVAL_KEY="$(sed -n 's/^LINEWATCH_INGESTION_METROLINX_EXTRACTION_API_KEY=//p' "$ROOT_DIR/.env.local" \
    | head -n 1 | tr -d "\"' ")"
fi
if [[ -z "${LINEWATCH_NOTICE_EVAL_KEY:-}" ]]; then
  echo "Set LINEWATCH_NOTICE_EVAL_KEY or LINEWATCH_INGESTION_METROLINX_EXTRACTION_API_KEY in .env.local." >&2
  exit 2
fi
export LINEWATCH_NOTICE_EVAL_KEY

WORK_DIR="$(mktemp -d)"
chmod 700 "$WORK_DIR"
trap 'rm -rf "$WORK_DIR"' EXIT
mkdir -p "$OUT_DIR"
rsync -a --exclude target "$ROOT_DIR/backend/" "$WORK_DIR/backend/"

# NODE_ENV from the shell must not leak into the build. Progress lines stream as each notice is read.
env -u NODE_ENV mvn -q -B -f "$WORK_DIR/backend/pom.xml" test -Dtest=NoticeReadingEvalTest \
  -Dsurefire.failIfNoSpecifiedTests=false -Dnotice.eval.out="$OUT_DIR" "$@" 2>&1 \
  | tee "$WORK_DIR/maven.log" | grep --line-buffered -E '^EVAL ' || true
if ! grep -q '^EVAL report ' "$WORK_DIR/maven.log"; then
  tail -n 40 "$WORK_DIR/maven.log" >&2
  exit 1
fi
report="$(sed -n 's/^EVAL report //p' "$WORK_DIR/maven.log" | tail -n 1)"
cat "$report"
