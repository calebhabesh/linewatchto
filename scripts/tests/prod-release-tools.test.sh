#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT_DIR"

source "$ROOT_DIR/scripts/lib/prod-release.sh"

PROD_ENV=.env.production.example
TEST_SHA=0123456789abcdef0123456789abcdef01234567
TEST_DIGEST=sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
TEST_TMP="$(mktemp -d)"
TEST_COUNT=0

cleanup() {
  rm -rf "$TEST_TMP"
}
trap cleanup EXIT

fail() {
  printf 'FAIL: %s\n' "$*" >&2
  return 1
}

assert_contains() {
  local haystack="$1"
  local needle="$2"

  [[ "$haystack" == *"$needle"* ]] || fail "expected output to contain: $needle"
}

assert_not_contains() {
  local haystack="$1"
  local needle="$2"

  [[ "$haystack" != *"$needle"* ]] || fail "expected output not to contain: $needle"
}

assert_equals() {
  local actual="$1"
  local expected="$2"

  [[ "$actual" == "$expected" ]] || fail "expected '$expected', got '$actual'"
}

run_test() {
  local name="$1"
  local status
  shift

  set +e
  (
    set -e
    "$@"
  )
  status=$?
  set -e

  if [[ "$status" -eq 0 ]]; then
    TEST_COUNT=$((TEST_COUNT + 1))
    printf 'PASS: %s\n' "$name"
  else
    return 1
  fi
}

test_harness_failure_fixture() {
  assert_contains "actual" "missing"
  assert_contains "actual" "actual"
}

verify_test_harness() {
  local output
  local status

  set +e
  output="$(run_test "harness failure fixture" test_harness_failure_fixture 2>&1)"
  status=$?
  set -e

  if [[ "$status" -eq 0 ]]; then
    fail "test harness masked an early assertion failure"
    return 1
  fi

  assert_contains "$output" "FAIL: expected output to contain: missing"
  assert_not_contains "$output" "PASS: harness failure fixture"
}

test_requires_release_image_tag() {
  local output
  local status

  set +e
  output="$(
    env -u LINEWATCH_IMAGE_TAG \
      LINEWATCH_PROD_ENV_FILE="$PROD_ENV" \
      docker compose --env-file "$PROD_ENV" -f docker-compose.prod.yml config 2>&1
  )"
  status=$?
  set -e

  if [[ "$status" -eq 0 ]]; then
    fail "Compose rendering succeeded without LINEWATCH_IMAGE_TAG"
    return 1
  fi

  assert_contains "$output" "LINEWATCH_IMAGE_TAG"
}

test_renders_immutable_release_images() {
  local release_env="$TEST_TMP/.env.release"
  local output

  printf '%s\n' \
    'LINEWATCH_IMAGE_REGISTRY=ghcr.io/calebhabesh' \
    "LINEWATCH_IMAGE_TAG=$TEST_SHA" > "$release_env"

  output="$(
    env -u LINEWATCH_IMAGE_REGISTRY -u LINEWATCH_IMAGE_TAG \
      LINEWATCH_PROD_ENV_FILE="$PROD_ENV" \
      docker compose \
        --env-file "$PROD_ENV" \
        --env-file "$release_env" \
        -f docker-compose.prod.yml \
        --profile observability \
        config 2>&1
  )"

  assert_contains "$output" "ghcr.io/calebhabesh/linewatch-postgres:$TEST_SHA"
  assert_contains "$output" "ghcr.io/calebhabesh/linewatch-backend:$TEST_SHA"
  assert_contains "$output" "ghcr.io/calebhabesh/linewatch-frontend:$TEST_SHA"
  assert_contains "$output" "name: linewatchto_postgres_prod_data"
  assert_contains "$output" "name: linewatchto_redis_prod_data"
  assert_contains "$output" "name: linewatchto_caddy_data"
  assert_contains "$output" "name: linewatchto_caddy_config"
  assert_contains "$output" "name: linewatchto_alloy_prod_data"
  assert_contains "$output" "ghcr.io/calebhabesh/linewatch-schedule-assets:$TEST_SHA"
  assert_contains "$output" "name: linewatchto_schedule_assets_data"
  assert_contains "$output" "external: true"
  assert_not_contains "$output" "build:"
}

test_renders_digest_pinned_release_images() {
  local release_env="$TEST_TMP/.env.pinned-release"
  local output

  linewatch_write_release_env "$release_env" "ghcr.io/calebhabesh" "$TEST_SHA" \
    "ghcr.io/calebhabesh/linewatch-frontend@$TEST_DIGEST" \
    "ghcr.io/calebhabesh/linewatch-backend@$TEST_DIGEST" \
    "ghcr.io/calebhabesh/linewatch-postgres@$TEST_DIGEST" \
    "ghcr.io/calebhabesh/linewatch-schedule-assets@$TEST_DIGEST"

  output="$(
    env -u LINEWATCH_IMAGE_REGISTRY -u LINEWATCH_IMAGE_TAG \
      -u LINEWATCH_FRONTEND_IMAGE -u LINEWATCH_BACKEND_IMAGE -u LINEWATCH_POSTGRES_IMAGE -u LINEWATCH_SCHEDULE_ASSETS_IMAGE \
      LINEWATCH_PROD_ENV_FILE="$PROD_ENV" \
      docker compose --env-file "$PROD_ENV" --env-file "$release_env" \
        -f docker-compose.prod.yml config 2>&1
  )"

  assert_contains "$output" "ghcr.io/calebhabesh/linewatch-frontend@$TEST_DIGEST"
  assert_contains "$output" "ghcr.io/calebhabesh/linewatch-backend@$TEST_DIGEST"
  assert_contains "$output" "ghcr.io/calebhabesh/linewatch-postgres@$TEST_DIGEST"
  assert_contains "$output" "ghcr.io/calebhabesh/linewatch-schedule-assets@$TEST_DIGEST"
  assert_not_contains "$output" "linewatch-frontend:$TEST_SHA"
  assert_not_contains "$output" "linewatch-schedule-assets:$TEST_SHA"
}

test_release_env_rejects_partial_or_bad_pins() {
  local release_env="$TEST_TMP/.env.invalid-pins"
  local status
  linewatch_write_release_env "$release_env" "ghcr.io/calebhabesh" "$TEST_SHA"

  set +e
  linewatch_write_release_env "$release_env" "ghcr.io/calebhabesh" "$TEST_SHA" \
    "ghcr.io/calebhabesh/linewatch-frontend@$TEST_DIGEST" "" "" >/dev/null 2>&1
  status=$?
  set -e
  assert_equals "$status" "1"

  set +e
  linewatch_write_release_env "$release_env" "ghcr.io/calebhabesh" "$TEST_SHA" \
    "ghcr.io/calebhabesh/linewatch-frontend@$TEST_DIGEST" \
    "ghcr.io/calebhabesh/linewatch-backend@sha256:bad" \
    "ghcr.io/calebhabesh/linewatch-postgres@$TEST_DIGEST" >/dev/null 2>&1
  status=$?
  set -e
  assert_equals "$status" "1"
  assert_not_contains "$(cat "$release_env")" "LINEWATCH_FRONTEND_IMAGE"

  set +e
  linewatch_write_release_env "$release_env" "ghcr.io/calebhabesh" "$TEST_SHA" "" "" "" \
    "ghcr.io/calebhabesh/linewatch-schedule-assets@$TEST_DIGEST" >/dev/null 2>&1
  status=$?
  set -e
  assert_equals "$status" "1"

  set +e
  linewatch_write_release_env "$release_env" "ghcr.io/calebhabesh" "$TEST_SHA" \
    "ghcr.io/calebhabesh/linewatch-frontend@$TEST_DIGEST" \
    "ghcr.io/calebhabesh/linewatch-backend@$TEST_DIGEST" \
    "ghcr.io/calebhabesh/linewatch-postgres@$TEST_DIGEST" \
    "ghcr.io/calebhabesh/linewatch-frontend@$TEST_DIGEST" >/dev/null 2>&1
  status=$?
  set -e
  assert_equals "$status" "1"
  assert_not_contains "$(cat "$release_env")" "LINEWATCH_SCHEDULE_ASSETS_IMAGE"
}

test_initializes_only_missing_external_volumes() {
  local temp_dir
  local fake_docker
  local log
  local output

  temp_dir="$(mktemp -d "$TEST_TMP/volumes.XXXXXX")"
  fake_docker="$temp_dir/docker"
  log="$temp_dir/docker.log"

  cat > "$fake_docker" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" >> "${FAKE_DOCKER_LOG:?}"
if [[ "$*" == "volume inspect linewatchto_postgres_prod_data" ]]; then
  exit 0
fi
if [[ "$*" == volume\ inspect\ * ]]; then
  exit 1
fi
EOF
  chmod +x "$fake_docker"

  output="$(
    FAKE_DOCKER_LOG="$log" \
    DOCKER_BIN="$fake_docker" \
      "$ROOT_DIR/scripts/prod-init-volumes.sh"
  )"

  assert_contains "$output" "Existing production volume: linewatchto_postgres_prod_data"
  assert_not_contains "$(cat "$log")" "volume create --label ca.linewatchto.persistence=production linewatchto_postgres_prod_data"
  assert_contains "$(cat "$log")" "volume create --label ca.linewatchto.persistence=production linewatchto_redis_prod_data"
  assert_contains "$(cat "$log")" "volume create --label ca.linewatchto.persistence=production linewatchto_caddy_data"
  assert_contains "$(cat "$log")" "volume create --label ca.linewatchto.persistence=production linewatchto_caddy_config"
  assert_contains "$(cat "$log")" "volume create --label ca.linewatchto.persistence=production linewatchto_alloy_prod_data"
}

test_validates_full_lowercase_git_sha() {
  local output
  local status

  linewatch_validate_image_tag "$TEST_SHA"

  set +e
  output="$(linewatch_validate_image_tag "0123456" 2>&1)"
  status=$?
  set -e
  assert_equals "$status" "1"
  assert_equals "$output" "Error: image tag must be a full 40-character lowercase Git SHA"

  set +e
  output="$(linewatch_validate_image_tag "zzzz456789abcdef0123456789abcdef01234567" 2>&1)"
  status=$?
  set -e
  assert_equals "$status" "1"
  assert_equals "$output" "Error: image tag must be a full 40-character lowercase Git SHA"
}

test_builds_component_image_reference() {
  local output

  output="$(linewatch_image_ref "ghcr.io/calebhabesh/" frontend "$TEST_SHA")"

  assert_equals "$output" "ghcr.io/calebhabesh/linewatch-frontend:$TEST_SHA"
}

test_release_file_round_trip() {
  local release_env="$TEST_TMP/release-round-trip.env"

  linewatch_write_release_env "$release_env" "ghcr.io/calebhabesh///" "$TEST_SHA"

  assert_equals "$(linewatch_read_release_value "$release_env" LINEWATCH_IMAGE_TAG)" "$TEST_SHA"
  assert_equals \
    "$(linewatch_read_release_value "$release_env" LINEWATCH_IMAGE_REGISTRY)" \
    "ghcr.io/calebhabesh"
}

test_release_file_write_resists_temp_collision() {
  local release_env="$TEST_TMP/secure-release.env"
  local collision="${release_env}.tmp.$$"
  local caller_umask

  printf 'untrusted\n' > "$collision"
  chmod 0644 "$collision"
  umask 0027
  caller_umask="$(umask)"

  linewatch_write_release_env "$release_env" "ghcr.io/calebhabesh" "$TEST_SHA"

  assert_equals "$(stat -c '%a' "$release_env")" "600"
  assert_equals "$(cat "$collision")" "untrusted"
  assert_equals "$(stat -c '%a' "$collision")" "644"
  assert_equals "$(umask)" "$caller_umask"
}

test_rejects_directory_release_output() {
  local output_dir="$TEST_TMP/release-output-directory"
  local output
  local status
  local parent
  local basename
  local artifacts

  mkdir "$output_dir"

  set +e
  output="$(linewatch_write_release_env "$output_dir" "ghcr.io/calebhabesh" "$TEST_SHA" 2>&1)"
  status=$?
  set -e

  assert_equals "$status" "1"

  parent="${output_dir%/*}"
  basename="${output_dir##*/}"
  shopt -s nullglob
  artifacts=(
    "$output_dir"/*
    "${output_dir}.tmp."*
    "$parent/.${basename}.tmp."*
  )
  shopt -u nullglob

  assert_equals "${#artifacts[@]}" "0"
}

test_rejects_empty_release_output() {
  local output
  local status

  set +e
  output="$(linewatch_write_release_env "" "ghcr.io/calebhabesh" "$TEST_SHA" 2>&1)"
  status=$?
  set -e

  assert_equals "$status" "1"
}

test_requires_clean_git_worktree() {
  local repo="$TEST_TMP/clean-worktree"
  local output
  local status

  git init -q "$repo"
  git -C "$repo" config user.email "release-test@example.com"
  git -C "$repo" config user.name "Release Test"
  printf 'clean\n' > "$repo/tracked.txt"
  git -C "$repo" add tracked.txt
  git -C "$repo" commit -qm "test fixture"

  linewatch_require_clean_worktree "$repo"

  printf 'dirty\n' >> "$repo/tracked.txt"
  set +e
  output="$(linewatch_require_clean_worktree "$repo" 2>&1)"
  status=$?
  set -e

  assert_equals "$status" "1"
  assert_contains "$output" " M tracked.txt"
  assert_contains "$output" "Error: release builds require a clean Git worktree"
}

test_build_script_targets_arm64_registry_images() {
  local temp_dir="$TEST_TMP/build-script"
  local fake_docker
  local log
  local output

  mkdir "$temp_dir"
  fake_docker="$temp_dir/docker"
  log="$temp_dir/docker.log"

  cat > "$fake_docker" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" >> "${FAKE_DOCKER_LOG:?}"
if [[ "$*" == "buildx inspect linewatch-prod-builder" ]]; then
  exit 1
fi
if [[ "$*" == *"imagetools inspect "* ]]; then
  exit 1
fi
EOF
  chmod +x "$fake_docker"

  output="$(
    FAKE_DOCKER_LOG="$log" \
    DOCKER_BIN="$fake_docker" \
    LINEWATCH_SKIP_CLEAN_CHECK=true \
    LINEWATCH_RELEASE_SHA="$TEST_SHA" \
    NEXT_PUBLIC_LINEWATCH_GOOGLE_SITE_VERIFICATION=google-test-code \
    NEXT_PUBLIC_LINEWATCH_BING_SITE_VERIFICATION=bing-test-code \
      "$ROOT_DIR/scripts/prod-build-push.sh"
  )"

  assert_contains "$(cat "$log")" "buildx create --name linewatch-prod-builder"
  assert_contains "$(cat "$log")" "--platform linux/arm64"
  assert_contains "$(cat "$log")" "--build-arg NEXT_PUBLIC_LINEWATCH_SUPPORT_URL=https://ko-fi.com/linewatchto"
  assert_contains "$(cat "$log")" "--build-arg NEXT_PUBLIC_LINEWATCH_TRAIN_MARKER_REFRESH_MS=4000"
  assert_contains "$(cat "$log")" "--build-arg NEXT_PUBLIC_LINEWATCH_GOOGLE_SITE_VERIFICATION=google-test-code"
  assert_contains "$(cat "$log")" "--build-arg NEXT_PUBLIC_LINEWATCH_BING_SITE_VERIFICATION=bing-test-code"
  assert_contains "$(cat "$log")" "linewatch-frontend:$TEST_SHA"
  assert_contains "$(cat "$log")" "linewatch-backend:$TEST_SHA"
  assert_contains "$(cat "$log")" "linewatch-postgres:$TEST_SHA"
  assert_contains "$(cat "$log")" "--file $ROOT_DIR/services/schedule-assets/Dockerfile"
  assert_contains "$(cat "$log")" "linewatch-schedule-assets:$TEST_SHA"
  assert_contains "$output" "linewatch-schedule-assets:$TEST_SHA"
  assert_contains "$output" "scripts/prod-deploy.sh $TEST_SHA"
}

test_one_failed_image_build_fails_the_release() {
  local temp_dir="$TEST_TMP/failed-image-build"
  local fake_docker="$temp_dir/docker"
  local log="$temp_dir/docker.log"
  local output status=0

  mkdir -p "$temp_dir"
  cat > "$fake_docker" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "${FAKE_DOCKER_LOG:?}"
case "$*" in
  *"imagetools inspect "*) exit 1 ;;
  "buildx build "*linewatch-postgres:*) echo 'postgres build broke' >&2; exit 1 ;;
esac
EOF
  chmod +x "$fake_docker"

  output="$(FAKE_DOCKER_LOG="$log" DOCKER_BIN="$fake_docker" LINEWATCH_SKIP_CLEAN_CHECK=true \
    LINEWATCH_RELEASE_SHA="$TEST_SHA" "$ROOT_DIR/scripts/prod-build-push.sh" 2>&1)" || status=$?

  [[ "$status" != 0 ]] || fail "a failed image build must fail the release"
  assert_contains "$output" "postgres build broke"
  assert_contains "$output" "image build failed: postgres"
  assert_contains "$(cat "$log")" "linewatch-frontend:$TEST_SHA"
}

make_fake_release_registry() {
  local path="$1"

  cat > "$path" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" >> "${FAKE_DOCKER_LOG:?}"
if [[ "$*" == "buildx inspect linewatch-prod-builder" ]]; then
  exit 1
fi
if [[ "$*" == *"imagetools inspect "* ]]; then
  if [[ "$*" == *"--format {{json .Manifest}}"* ]]; then
    printf '{"digest":"%s"}\n' "${FAKE_DIGEST:?}"
    exit 0
  fi
  if [[ "$*" == *"--format {{json .Image}}"* ]]; then
    printf '{"architecture":"%s","os":"linux","config":{"Labels":{"org.opencontainers.image.revision":"%s"}}}\n' \
      "${FAKE_ARCH:-arm64}" "${FAKE_RELEASE_SHA:?}"
    exit 0
  fi
  [[ "${FAKE_IMAGE_EXISTS:-false}" == true ]]
fi
EOF
  chmod +x "$path"
}

test_publish_records_and_validates_exact_image_digests() {
  local temp_dir="$TEST_TMP/publish-release"
  local fake_docker="$temp_dir/docker"
  local log="$temp_dir/docker.log"
  local manifest="$temp_dir/release-images.env"
  local sha

  mkdir -p "$temp_dir"
  make_fake_release_registry "$fake_docker"
  sha="$(git -C "$ROOT_DIR" rev-parse HEAD)"
  FAKE_DOCKER_LOG="$log" FAKE_DIGEST="$TEST_DIGEST" FAKE_RELEASE_SHA="$sha" \
    DOCKER_BIN="$fake_docker" LINEWATCH_SKIP_CLEAN_CHECK=true LINEWATCH_RELEASE_HAS_SCHEDULE_ASSETS=true \
    LINEWATCH_RELEASE_MANIFEST_FILE="$manifest" \
      "$ROOT_DIR/scripts/prod-publish-release.sh" >/dev/null

  assert_equals "$(linewatch_read_release_value "$manifest" LINEWATCH_IMAGE_TAG)" "$sha"
  assert_equals "$(linewatch_read_release_value "$manifest" LINEWATCH_SCHEDULE_ASSETS_IMAGE)" \
    "ghcr.io/calebhabesh/linewatch-schedule-assets@$TEST_DIGEST"
  assert_contains "$(cat "$log")" "imagetools inspect ghcr.io/calebhabesh/linewatch-schedule-assets@$TEST_DIGEST"
  assert_equals "$(linewatch_read_release_value "$manifest" LINEWATCH_FRONTEND_IMAGE)" \
    "ghcr.io/calebhabesh/linewatch-frontend@$TEST_DIGEST"
  assert_contains "$(cat "$log")" "--platform linux/arm64"
  assert_contains "$(cat "$log")" "imagetools inspect ghcr.io/calebhabesh/linewatch-frontend@$TEST_DIGEST"

  : > "$log"
  FAKE_IMAGE_EXISTS=true FAKE_DOCKER_LOG="$log" FAKE_DIGEST="$TEST_DIGEST" FAKE_RELEASE_SHA="$sha" \
    DOCKER_BIN="$fake_docker" LINEWATCH_SKIP_CLEAN_CHECK=true \
    LINEWATCH_RELEASE_MANIFEST_FILE="$manifest" \
      "$ROOT_DIR/scripts/prod-publish-release.sh" >/dev/null
  assert_not_contains "$(cat "$log")" "buildx build"
}

# A repository with the files the images are built from, and a registry that remembers what was pushed.
make_reuse_setup() {
  local root="$1"

  mkdir -p "$root/repo"
  git -C "$ROOT_DIR" archive HEAD scripts/lib scripts/prod-build-push.sh scripts/prod-verify-release-manifest.sh \
    infra/postgres services/schedule-assets backend/Dockerfile backend/pom.xml .dockerignore frontend/package.json \
    scripts/generate-surface-catalog.mjs scripts/generate-go-bus-catalog.mjs scripts/generate-search-index.mjs |
    tar -x -C "$root/repo"
  cp "$ROOT_DIR"/scripts/prod-build-push.sh "$ROOT_DIR"/scripts/prod-verify-release-manifest.sh "$root/repo/scripts/"
  cp "$ROOT_DIR/scripts/lib/prod-release.sh" "$root/repo/scripts/lib/"
  mkdir -p "$root/repo/backend/src/main/resources/regional" "$root/repo/frontend/public/assets/linewatch/geographic"
  touch "$root/repo/backend/src/main/resources/regional/go-bus-stops.csv" \
    "$root/repo/frontend/public/assets/linewatch/geographic/ttc-catalog.json"
  git -C "$root/repo" init -q -b main
  reuse_commit "$root" first
  cat > "$root/docker" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" >> "${FAKE_DOCKER_LOG:?}"
tags="$FAKE_DOCKER_LOG.tags"
touch "$tags"
case "$*" in
  *"imagetools inspect "*"--format {{json .Manifest}}")
    [[ "${FAKE_BASE_FAIL:-false}" != true ]] || exit 1
    printf '{"digest":"%s"}\n' "${FAKE_BASE_DIGEST:?}" ;;
  *"imagetools inspect "*) grep -qxF "${*: -1}" "$tags" ;;
  *"imagetools create --tag "*) printf '%s\n' "$5" >> "$tags" ;;
  "buildx build "*)
    # The build may only see the files the inputs ID covers.
    [[ "$*" != *linewatch-postgres:* || "$*" != *:inputs-* ]] ||
      (cd "${*: -1}" && find . -type f | sort) > "$FAKE_DOCKER_LOG.postgres-context"
    while (($#)); do [[ "$1" != --tag ]] || printf '%s\n' "$2" >> "$tags"; shift; done ;;
esac
EOF
  chmod +x "$root/docker"
}

reuse_commit() {
  git -C "$1/repo" add -A
  git -C "$1/repo" -c user.name=t -c user.email=t@example.invalid -c commit.gpgsign=false commit -q --allow-empty -m "$2"
}

# Publishes HEAD and prints the images that were built rather than reused.
publish_reuse_release() {
  local root="$1"

  : > "$root/docker.log"
  env -u LINEWATCH_RELEASE_SHA FAKE_DOCKER_LOG="$root/docker.log" FAKE_BASE_DIGEST="${FAKE_BASE_DIGEST:-$TEST_DIGEST}" \
    DOCKER_BIN="$root/docker" "$root/repo/scripts/prod-build-push.sh" > "$root/output"
  sed -n 's|^buildx build .*linewatch-\([a-z-]*\):.*|\1|p' "$root/docker.log" | sort | paste -sd ' '
}

test_build_reuses_images_whose_files_did_not_change() {
  local root="$TEST_TMP/image-reuse"
  local other_base=sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc
  local sha

  make_reuse_setup "$root"
  assert_equals "$(publish_reuse_release "$root")" "backend frontend postgres schedule-assets"
  assert_equals "$(cat "$root/docker.log.postgres-context")" "$(printf './.dockerignore\n./infra/postgres/Dockerfile')"
  assert_contains "$(cat "$root/docker.log")" "--build-context postgres:17-bookworm=docker-image://postgres:17-bookworm@$TEST_DIGEST"

  # A frontend-only release: the others are the same images under the new SHA.
  printf '\n' >> "$root/repo/frontend/package.json"
  reuse_commit "$root" frontend
  assert_equals "$(publish_reuse_release "$root")" "frontend"
  sha="$(git -C "$root/repo" rev-parse HEAD)"
  assert_contains "$(cat "$root/docker.log")" "imagetools create --tag ghcr.io/calebhabesh/linewatch-postgres:$sha ghcr.io/calebhabesh/linewatch-postgres:inputs-"

  # Its own files, a file its Dockerfile copies, and a base image published again each rebuild it.
  printf 'RUN true\n' >> "$root/repo/infra/postgres/Dockerfile"
  reuse_commit "$root" postgres
  assert_equals "$(publish_reuse_release "$root")" "frontend postgres"
  printf 'x\n' > "$root/repo/backend/src/main/resources/regional/go-bus-stops.csv"
  reuse_commit "$root" stops
  assert_equals "$(publish_reuse_release "$root")" "backend frontend schedule-assets"
  reuse_commit "$root" base
  assert_equals "$(FAKE_BASE_DIGEST="$other_base" publish_reuse_release "$root")" "backend frontend postgres schedule-assets"

  # When the base images cannot be read, or on request, everything is built.
  reuse_commit "$root" unreadable
  assert_equals "$(FAKE_BASE_FAIL=true publish_reuse_release "$root")" "backend frontend postgres schedule-assets"
  reuse_commit "$root" forced
  assert_equals "$(LINEWATCH_ALLOW_IMAGE_OVERWRITE=true publish_reuse_release "$root")" "backend frontend postgres schedule-assets"
}

test_manifest_verification_accepts_only_unchanged_older_images() {
  local root="$TEST_TMP/verify-reuse"
  local manifest="$root/release-images.env"
  local first inputs sha

  make_reuse_setup "$root"
  first="$(git -C "$root/repo" rev-parse HEAD)"
  inputs="$(linewatch_image_inputs_id "$root/repo" HEAD postgres)"
  reuse_commit "$root" later
  sha="$(git -C "$root/repo" rev-parse HEAD)"
  cat > "$root/docker" <<'EOF'
#!/usr/bin/env bash
[[ "$*" == *.Manifest* ]] && { printf '{"digest":"%s"}\n' "$FAKE_DIGEST"; exit; }
revision="$FAKE_SHA"
[[ "$*" != *"linewatch-$FAKE_OLD@"* ]] || revision="$FAKE_FIRST"
printf '{"architecture":"arm64","os":"linux","config":{"Labels":{"org.opencontainers.image.revision":"%s","ca.linewatchto.image.inputs":"%s"}}}\n' \
  "$revision" "$FAKE_INPUTS"
EOF
  # Pins for the release at $1, whose image $2 was built by the first commit from inputs $3.
  verify() {
    linewatch_write_release_env "$manifest" "ghcr.io/calebhabesh" "$1" \
      "ghcr.io/calebhabesh/linewatch-frontend@$TEST_DIGEST" "ghcr.io/calebhabesh/linewatch-backend@$TEST_DIGEST" \
      "ghcr.io/calebhabesh/linewatch-postgres@$TEST_DIGEST" "ghcr.io/calebhabesh/linewatch-schedule-assets@$TEST_DIGEST"
    FAKE_DIGEST="$TEST_DIGEST" FAKE_SHA="$1" FAKE_FIRST="$first" FAKE_OLD="$2" FAKE_INPUTS="$3" DOCKER_BIN="$root/docker" \
      "$root/repo/scripts/prod-verify-release-manifest.sh" "$manifest" "$1" 2>&1
  }

  assert_contains "$(verify "$sha" postgres "$inputs")" "Verified ghcr.io/calebhabesh/linewatch-postgres@"
  ! verify "$sha" postgres "" >/dev/null || fail "an older image without an inputs label must be rejected"
  ! verify "$sha" backend "$inputs" >/dev/null || fail "another image's inputs must be rejected"
  ! verify "$sha" frontend "$inputs" >/dev/null || fail "a frontend from another release must be rejected"

  printf 'RUN true\n' >> "$root/repo/infra/postgres/Dockerfile"
  reuse_commit "$root" changed
  ! verify "$(git -C "$root/repo" rev-parse HEAD)" postgres "$inputs" >/dev/null ||
    fail "an image from before its files changed must be rejected"
}

test_manifest_verification_rejects_wrong_architecture() {
  local temp_dir="$TEST_TMP/manifest-wrong-arch"
  local fake_docker="$temp_dir/docker"
  local log="$temp_dir/docker.log"
  local manifest="$temp_dir/release-images.env"
  local status

  mkdir -p "$temp_dir"
  make_fake_release_registry "$fake_docker"
  linewatch_write_release_env "$manifest" "ghcr.io/calebhabesh" "$TEST_SHA" \
    "ghcr.io/calebhabesh/linewatch-frontend@$TEST_DIGEST" \
    "ghcr.io/calebhabesh/linewatch-backend@$TEST_DIGEST" \
    "ghcr.io/calebhabesh/linewatch-postgres@$TEST_DIGEST"

  set +e
  FAKE_ARCH=amd64 FAKE_DOCKER_LOG="$log" FAKE_DIGEST="$TEST_DIGEST" FAKE_RELEASE_SHA="$TEST_SHA" \
    DOCKER_BIN="$fake_docker" \
      "$ROOT_DIR/scripts/prod-verify-release-manifest.sh" "$manifest" "$TEST_SHA" >/dev/null 2>&1
  status=$?
  set -e
  assert_equals "$status" "1"
}

test_manifest_verification_rejects_changed_digest() {
  local temp_dir="$TEST_TMP/manifest-changed-digest"
  local fake_docker="$temp_dir/docker"
  local log="$temp_dir/docker.log"
  local manifest="$temp_dir/release-images.env"
  local changed_digest=sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
  local status

  mkdir -p "$temp_dir"
  make_fake_release_registry "$fake_docker"
  linewatch_write_release_env "$manifest" "ghcr.io/calebhabesh" "$TEST_SHA" \
    "ghcr.io/calebhabesh/linewatch-frontend@$TEST_DIGEST" \
    "ghcr.io/calebhabesh/linewatch-backend@$TEST_DIGEST" \
    "ghcr.io/calebhabesh/linewatch-postgres@$TEST_DIGEST"

  set +e
  FAKE_DOCKER_LOG="$log" FAKE_DIGEST="$changed_digest" FAKE_RELEASE_SHA="$TEST_SHA" \
    DOCKER_BIN="$fake_docker" \
      "$ROOT_DIR/scripts/prod-verify-release-manifest.sh" "$manifest" "$TEST_SHA" >/dev/null 2>&1
  status=$?
  set -e
  assert_equals "$status" "1"
}

test_compose_wrapper_loads_runtime_and_release_env() {
  local temp_dir
  local fake_docker
  local log
  local prod_env
  local release_env

  temp_dir="$(mktemp -d "$TEST_TMP/compose.XXXXXX")"
  fake_docker="$temp_dir/docker"
  log="$temp_dir/docker.log"
  prod_env="$temp_dir/.env.production"
  release_env="$temp_dir/.env.release"

  printf 'POSTGRES_PASSWORD=test\n' > "$prod_env"
  linewatch_write_release_env "$release_env" "ghcr.io/calebhabesh" "$TEST_SHA"

  cat > "$fake_docker" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" > "${FAKE_DOCKER_LOG:?}"
EOF
  chmod +x "$fake_docker"

  FAKE_DOCKER_LOG="$log" \
  DOCKER_BIN="$fake_docker" \
  LINEWATCH_PROD_ENV_FILE="$prod_env" \
  LINEWATCH_RELEASE_ENV_FILE="$release_env" \
    "$ROOT_DIR/scripts/prod-compose.sh" ps

  assert_contains "$(cat "$log")" "--env-file $prod_env"
  assert_contains "$(cat "$log")" "--env-file $release_env"
  assert_contains "$(cat "$log")" "--project-name linewatchto"
  assert_contains "$(cat "$log")" "docker-compose.prod.yml ps"

  FAKE_DOCKER_LOG="$log" \
  DOCKER_BIN="$fake_docker" \
  LINEWATCH_PROD_ENV_FILE="$prod_env" \
  LINEWATCH_RELEASE_ENV_FILE="$release_env" \
  LINEWATCH_PROD_COMPOSE_PROJECT=linewatch-override \
    "$ROOT_DIR/scripts/prod-compose.sh" ps

  assert_contains "$(cat "$log")" "--project-name linewatch-override"
}

make_fake_backup_docker() {
  local path="$1"

  cat > "$path" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
if [[ "${FAKE_BACKUP_FAIL:-false}" == "true" ]]; then
  printf 'incomplete dump\n'
  exit 23
fi
printf '%s\n' '-- PostgreSQL database dump complete'
EOF
  chmod +x "$path"
}

test_backup_keeps_only_latest_verified_dump() {
  local temp_dir
  local backup_dir
  local prod_env
  local release_env
  local fake_docker
  local old_backup
  local output
  local backups

  temp_dir="$(mktemp -d "$TEST_TMP/backup-success.XXXXXX")"
  backup_dir="$temp_dir/backups"
  prod_env="$temp_dir/.env.production"
  release_env="$temp_dir/.env.release"
  fake_docker="$temp_dir/docker"
  old_backup="$backup_dir/linewatch-postgres-20000101T000000Z.sql.gz"

  mkdir "$backup_dir"
  printf 'POSTGRES_PASSWORD=test\n' > "$prod_env"
  linewatch_write_release_env "$release_env" "ghcr.io/calebhabesh" "$TEST_SHA"
  make_fake_backup_docker "$fake_docker"
  printf 'old dump\n' | gzip > "$old_backup"

  output="$(
    DOCKER_BIN="$fake_docker" \
    LINEWATCH_BACKUP_DIR="$backup_dir" \
    LINEWATCH_PROD_ENV_FILE="$prod_env" \
    LINEWATCH_RELEASE_ENV_FILE="$release_env" \
      "$ROOT_DIR/scripts/prod-backup-postgres.sh"
  )"

  gzip -t "$output"
  assert_contains "$(gzip -dc "$output")" "PostgreSQL database dump complete"
  [[ ! -e "$old_backup" ]] || fail "expected the older backup to be removed"

  shopt -s nullglob
  backups=("$backup_dir"/linewatch-postgres-*.sql.gz)
  shopt -u nullglob
  assert_equals "${#backups[@]}" "1"
}

test_failed_backup_preserves_previous_dump() {
  local temp_dir
  local backup_dir
  local prod_env
  local release_env
  local fake_docker
  local old_backup
  local output
  local status
  local backups
  local temporary_files

  temp_dir="$(mktemp -d "$TEST_TMP/backup-failure.XXXXXX")"
  backup_dir="$temp_dir/backups"
  prod_env="$temp_dir/.env.production"
  release_env="$temp_dir/.env.release"
  fake_docker="$temp_dir/docker"
  old_backup="$backup_dir/linewatch-postgres-20000101T000000Z.sql.gz"

  mkdir "$backup_dir"
  printf 'POSTGRES_PASSWORD=test\n' > "$prod_env"
  linewatch_write_release_env "$release_env" "ghcr.io/calebhabesh" "$TEST_SHA"
  make_fake_backup_docker "$fake_docker"
  printf 'old dump\n' | gzip > "$old_backup"

  set +e
  output="$(
    FAKE_BACKUP_FAIL=true \
    DOCKER_BIN="$fake_docker" \
    LINEWATCH_BACKUP_DIR="$backup_dir" \
    LINEWATCH_PROD_ENV_FILE="$prod_env" \
    LINEWATCH_RELEASE_ENV_FILE="$release_env" \
      "$ROOT_DIR/scripts/prod-backup-postgres.sh" 2>&1
  )"
  status=$?
  set -e

  assert_equals "$status" "23"
  gzip -t "$old_backup"

  shopt -s nullglob
  backups=("$backup_dir"/linewatch-postgres-*.sql.gz)
  temporary_files=("$backup_dir"/.linewatch-postgres-*.tmp.*)
  shopt -u nullglob
  assert_equals "${#backups[@]}" "1"
  assert_equals "${backups[0]}" "$old_backup"
  assert_equals "${#temporary_files[@]}" "0"
}

make_fake_deploy_docker() {
  local path="$1"

  cat > "$path" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" >> "${FAKE_DOCKER_LOG:?}"
if [[ " $* " == *" up "* ]] && [[ "${FAKE_DOCKER_UP_FAIL:-false}" == "true" ]]; then
  exit 23
fi
if [[ "$*" == *"exec -T caddy caddy reload"* ]]; then
  cat > "${FAKE_DOCKER_LOG%.log}.caddyfile"
  [[ "${FAKE_CADDY_RELOAD_FAIL:-false}" != "true" ]] || exit 25
fi
if [[ "$*" == *" up "*" backend" ]] && [[ "${FAKE_BACKEND_UP_FAIL:-false}" == "true" ]]; then
  exit 25
fi
if [[ "$*" == "image prune -a --force" ]] && [[ "${FAKE_DOCKER_PRUNE_FAIL:-false}" == "true" ]]; then
  exit 24
fi
EOF
  chmod +x "$path"
}

test_deploy_promotes_release_after_healthy_start() {
  local temp_dir
  local prod_env
  local release_env
  local fake_docker
  local log
  local output
  local new_sha="abcdef0123456789abcdef0123456789abcdef01"

  temp_dir="$(mktemp -d "$TEST_TMP/deploy-success.XXXXXX")"
  prod_env="$temp_dir/.env.production"
  release_env="$temp_dir/.env.release"
  fake_docker="$temp_dir/docker"
  log="$temp_dir/docker.log"

  printf 'POSTGRES_PASSWORD=test\n' > "$prod_env"
  linewatch_write_release_env "$release_env" "ghcr.io/calebhabesh" "$TEST_SHA"
  make_fake_deploy_docker "$fake_docker"

  output="$(
    FAKE_DOCKER_LOG="$log" \
    DOCKER_BIN="$fake_docker" \
    LINEWATCH_PROD_ENV_FILE="$prod_env" \
    LINEWATCH_RELEASE_ENV_FILE="$release_env" \
    LINEWATCH_DEPLOY_SKIP_CONFIG_CHECK=true \
      "$ROOT_DIR/scripts/prod-deploy.sh" "$new_sha"
  )"

  assert_equals "$(linewatch_read_release_value "$release_env" LINEWATCH_IMAGE_TAG)" "$new_sha"
  assert_contains "$(cat "$log")" "pull postgres backend frontend"
  # The backend alone first, so the old frontend keeps serving; then everything else.
  assert_equals "$(grep -o ' up -d .*' "$log")" \
    " up -d --no-build --wait --wait-timeout 240 backend
 up -d --no-build --wait --wait-timeout 240 --remove-orphans"
  assert_contains "$(cat "$log")" "run --rm --no-deps --entrypoint caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile"
  # Caddy takes the new file from stdin and is never recreated for it, which would drop requests.
  assert_contains "$(cat "$log")" "exec -T caddy caddy reload --config - --adapter caddyfile"
  cmp "$temp_dir/docker.caddyfile" "$ROOT_DIR/Caddyfile"
  assert_not_contains "$(cat "$log")" "--force-recreate"
  assert_contains "$(cat "$log")" "image prune -a --force"
  assert_contains "$output" "Deployed LineWatchTO release $new_sha."
}

test_deploy_promotes_exact_image_pins() {
  local temp_dir="$TEST_TMP/deploy-pinned"
  local prod_env="$temp_dir/.env.production"
  local release_env="$temp_dir/.env.release"
  local fake_docker="$temp_dir/docker"
  local log="$temp_dir/docker.log"
  local new_sha="abcdef0123456789abcdef0123456789abcdef01"

  mkdir -p "$temp_dir"
  printf 'POSTGRES_PASSWORD=test\n' > "$prod_env"
  linewatch_write_release_env "$release_env" "ghcr.io/calebhabesh" "$TEST_SHA"
  make_fake_deploy_docker "$fake_docker"

  FAKE_DOCKER_LOG="$log" DOCKER_BIN="$fake_docker" \
  LINEWATCH_PROD_ENV_FILE="$prod_env" LINEWATCH_RELEASE_ENV_FILE="$release_env" \
  LINEWATCH_DEPLOY_SKIP_CONFIG_CHECK=true \
  LINEWATCH_FRONTEND_IMAGE="ghcr.io/calebhabesh/linewatch-frontend@$TEST_DIGEST" \
  LINEWATCH_BACKEND_IMAGE="ghcr.io/calebhabesh/linewatch-backend@$TEST_DIGEST" \
  LINEWATCH_POSTGRES_IMAGE="ghcr.io/calebhabesh/linewatch-postgres@$TEST_DIGEST" \
    "$ROOT_DIR/scripts/prod-deploy.sh" "$new_sha" >/dev/null

  assert_equals "$(linewatch_read_release_value "$release_env" LINEWATCH_IMAGE_TAG)" "$new_sha"
  assert_equals "$(linewatch_read_release_value "$release_env" LINEWATCH_FRONTEND_IMAGE)" \
    "ghcr.io/calebhabesh/linewatch-frontend@$TEST_DIGEST"
  assert_contains "$(cat "$log")" "pull postgres backend frontend"
}

test_deploy_keeps_previous_release_when_caddy_reload_fails() {
  local temp_dir
  local prod_env
  local release_env
  local fake_docker
  local log
  local output
  local status
  local new_sha="abcdef0123456789abcdef0123456789abcdef01"

  temp_dir="$(mktemp -d "$TEST_TMP/deploy-caddy-failure.XXXXXX")"
  prod_env="$temp_dir/.env.production"
  release_env="$temp_dir/.env.release"
  fake_docker="$temp_dir/docker"
  log="$temp_dir/docker.log"

  printf 'POSTGRES_PASSWORD=test\n' > "$prod_env"
  linewatch_write_release_env "$release_env" "ghcr.io/calebhabesh" "$TEST_SHA"
  make_fake_deploy_docker "$fake_docker"

  set +e
  output="$(
    FAKE_DOCKER_LOG="$log" \
    FAKE_CADDY_RELOAD_FAIL=true \
    DOCKER_BIN="$fake_docker" \
    LINEWATCH_PROD_ENV_FILE="$prod_env" \
    LINEWATCH_RELEASE_ENV_FILE="$release_env" \
    LINEWATCH_DEPLOY_SKIP_CONFIG_CHECK=true \
      "$ROOT_DIR/scripts/prod-deploy.sh" "$new_sha" 2>&1
  )"
  status=$?
  set -e

  assert_equals "$status" "1"
  assert_equals "$(linewatch_read_release_value "$release_env" LINEWATCH_IMAGE_TAG)" "$TEST_SHA"
  assert_contains "$output" "Caddy could not load the production configuration"
  assert_not_contains "$(cat "$log")" "image prune"
}

test_deploy_keeps_previous_release_after_failed_start() {
  local temp_dir
  local prod_env
  local release_env
  local fake_docker
  local log
  local output
  local status
  local new_sha="abcdef0123456789abcdef0123456789abcdef01"

  temp_dir="$(mktemp -d "$TEST_TMP/deploy-failure.XXXXXX")"
  prod_env="$temp_dir/.env.production"
  release_env="$temp_dir/.env.release"
  fake_docker="$temp_dir/docker"
  log="$temp_dir/docker.log"

  printf 'POSTGRES_PASSWORD=test\n' > "$prod_env"
  linewatch_write_release_env "$release_env" "ghcr.io/calebhabesh" "$TEST_SHA"
  make_fake_deploy_docker "$fake_docker"

  set +e
  output="$(
    FAKE_DOCKER_LOG="$log" \
    FAKE_DOCKER_UP_FAIL=true \
    DOCKER_BIN="$fake_docker" \
    LINEWATCH_PROD_ENV_FILE="$prod_env" \
    LINEWATCH_RELEASE_ENV_FILE="$release_env" \
    LINEWATCH_DEPLOY_SKIP_CONFIG_CHECK=true \
      "$ROOT_DIR/scripts/prod-deploy.sh" "$new_sha" 2>&1
  )"
  status=$?
  set -e

  assert_equals "$status" "1"
  assert_equals "$(linewatch_read_release_value "$release_env" LINEWATCH_IMAGE_TAG)" "$TEST_SHA"
  assert_contains "$output" "Deployment failed for release $new_sha."
  assert_not_contains "$(cat "$log")" "image prune"
}

test_deploy_leaves_the_old_frontend_when_the_backend_does_not_start() {
  local temp_dir="$TEST_TMP/deploy-backend-failure"
  local log="$temp_dir/docker.log"
  local status=0

  mkdir -p "$temp_dir"
  printf 'POSTGRES_PASSWORD=test\n' > "$temp_dir/.env.production"
  linewatch_write_release_env "$temp_dir/.env.release" "ghcr.io/calebhabesh" "$TEST_SHA"
  make_fake_deploy_docker "$temp_dir/docker"

  FAKE_DOCKER_LOG="$log" FAKE_BACKEND_UP_FAIL=true DOCKER_BIN="$temp_dir/docker" \
  LINEWATCH_PROD_ENV_FILE="$temp_dir/.env.production" LINEWATCH_RELEASE_ENV_FILE="$temp_dir/.env.release" \
  LINEWATCH_DEPLOY_SKIP_CONFIG_CHECK=true \
    "$ROOT_DIR/scripts/prod-deploy.sh" abcdef0123456789abcdef0123456789abcdef01 >/dev/null 2>&1 || status=$?

  assert_equals "$status" "1"
  assert_equals "$(grep -c ' up -d ' "$log")" "1"
  assert_not_contains "$(cat "$log")" "caddy reload"
  assert_equals "$(linewatch_read_release_value "$temp_dir/.env.release" LINEWATCH_IMAGE_TAG)" "$TEST_SHA"
}

test_deploy_keeps_success_when_image_prune_fails() {
  local temp_dir
  local prod_env
  local release_env
  local fake_docker
  local log
  local output
  local new_sha="abcdef0123456789abcdef0123456789abcdef01"

  temp_dir="$(mktemp -d "$TEST_TMP/deploy-prune-failure.XXXXXX")"
  prod_env="$temp_dir/.env.production"
  release_env="$temp_dir/.env.release"
  fake_docker="$temp_dir/docker"
  log="$temp_dir/docker.log"

  printf 'POSTGRES_PASSWORD=test\n' > "$prod_env"
  linewatch_write_release_env "$release_env" "ghcr.io/calebhabesh" "$TEST_SHA"
  make_fake_deploy_docker "$fake_docker"

  output="$(
    FAKE_DOCKER_LOG="$log" \
    FAKE_DOCKER_PRUNE_FAIL=true \
    DOCKER_BIN="$fake_docker" \
    LINEWATCH_PROD_ENV_FILE="$prod_env" \
    LINEWATCH_RELEASE_ENV_FILE="$release_env" \
    LINEWATCH_DEPLOY_SKIP_CONFIG_CHECK=true \
      "$ROOT_DIR/scripts/prod-deploy.sh" "$new_sha" 2>&1
  )"

  assert_equals "$(linewatch_read_release_value "$release_env" LINEWATCH_IMAGE_TAG)" "$new_sha"
  assert_contains "$(cat "$log")" "image prune -a --force"
  assert_contains "$output" "Warning: deployment succeeded, but unused Docker image cleanup failed."
  assert_contains "$output" "Deployed LineWatchTO release $new_sha."
}

make_fake_remote_release_checkout() {
  local checkout="$1"
  local bin_dir="$2"

  mkdir -p "$checkout/scripts" "$bin_dir"
  touch "$checkout/.env.production" "$checkout/.env.release"
  cat > "$bin_dir/git" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
printf 'git %s\n' "$*" >> "${FAKE_RELEASE_LOG:?}"
if [[ "$*" == 'status --porcelain --untracked-files=no' && "${FAKE_GIT_STATUS_FAIL:-false}" == true ]]; then
  exit 44
fi
EOF
  cat > "$checkout/scripts/prod-backup-postgres.sh" <<'EOF'
#!/usr/bin/env bash
printf 'backup\n' >> "${FAKE_RELEASE_LOG:?}"
[[ "${FAKE_BACKUP_FAIL:-false}" != true ]]
EOF
  cat > "$checkout/scripts/prod-deploy.sh" <<'EOF'
#!/usr/bin/env bash
printf 'deploy %s\n' "$1" >> "${FAKE_RELEASE_LOG:?}"
if [[ -n "${LINEWATCH_FRONTEND_IMAGE:-}" ]]; then
  printf 'pin %s\n' "$LINEWATCH_FRONTEND_IMAGE" >> "${FAKE_RELEASE_LOG:?}"
fi
if [[ -n "${LINEWATCH_SCHEDULE_ASSETS_IMAGE:-}" ]]; then
  printf 'pin %s\n' "$LINEWATCH_SCHEDULE_ASSETS_IMAGE" >> "${FAKE_RELEASE_LOG:?}"
fi
EOF
  chmod +x "$bin_dir/git" \
    "$checkout/scripts/prod-backup-postgres.sh" "$checkout/scripts/prod-deploy.sh"
}

test_remote_release_backs_up_before_deploy() {
  local temp_dir="$TEST_TMP/remote-release-success"
  local checkout="$temp_dir/checkout"
  local bin_dir="$temp_dir/bin"
  local log="$temp_dir/release.log"
  local expected

  make_fake_remote_release_checkout "$checkout" "$bin_dir"
  FAKE_RELEASE_LOG="$log" PATH="$bin_dir:$PATH" \
    bash "$ROOT_DIR/scripts/prod-remote-release.sh" "$TEST_SHA" "$checkout"

  expected="$(printf 'git status --porcelain --untracked-files=no\ngit fetch --no-tags origin main\ngit cat-file -e %s^{commit}\ngit merge-base --is-ancestor %s FETCH_HEAD\nbackup\ngit checkout --detach %s\ndeploy %s' "$TEST_SHA" "$TEST_SHA" "$TEST_SHA" "$TEST_SHA")"
  assert_equals "$(cat "$log")" "$expected"
}

test_remote_release_stops_after_failed_backup() {
  local temp_dir="$TEST_TMP/remote-release-backup-failure"
  local checkout="$temp_dir/checkout"
  local bin_dir="$temp_dir/bin"
  local log="$temp_dir/release.log"
  local status

  make_fake_remote_release_checkout "$checkout" "$bin_dir"
  set +e
  FAKE_RELEASE_LOG="$log" FAKE_BACKUP_FAIL=true PATH="$bin_dir:$PATH" \
    bash "$ROOT_DIR/scripts/prod-remote-release.sh" "$TEST_SHA" "$checkout"
  status=$?
  set -e

  assert_equals "$status" "1"
  assert_contains "$(cat "$log")" "backup"
  assert_not_contains "$(cat "$log")" "git checkout"
  assert_not_contains "$(cat "$log")" "deploy"
}

test_remote_release_stops_when_checkout_cannot_be_inspected() {
  local temp_dir="$TEST_TMP/remote-release-status-failure"
  local checkout="$temp_dir/checkout"
  local bin_dir="$temp_dir/bin"
  local log="$temp_dir/release.log"
  local status

  make_fake_remote_release_checkout "$checkout" "$bin_dir"
  set +e
  FAKE_RELEASE_LOG="$log" FAKE_GIT_STATUS_FAIL=true PATH="$bin_dir:$PATH" \
    bash "$ROOT_DIR/scripts/prod-remote-release.sh" "$TEST_SHA" "$checkout" >/dev/null 2>&1
  status=$?
  set -e

  assert_equals "$status" "1"
  assert_not_contains "$(cat "$log")" "backup"
  assert_not_contains "$(cat "$log")" "deploy"
}

test_remote_release_passes_verified_image_pins() {
  local temp_dir="$TEST_TMP/remote-release-pins"
  local checkout="$temp_dir/checkout"
  local bin_dir="$temp_dir/bin"
  local log="$temp_dir/release.log"

  make_fake_remote_release_checkout "$checkout" "$bin_dir"
  FAKE_RELEASE_LOG="$log" PATH="$bin_dir:$PATH" \
    bash "$ROOT_DIR/scripts/prod-remote-release.sh" "$TEST_SHA" "$checkout" \
      "ghcr.io/calebhabesh/linewatch-frontend@$TEST_DIGEST" \
      "ghcr.io/calebhabesh/linewatch-backend@$TEST_DIGEST" \
      "ghcr.io/calebhabesh/linewatch-postgres@$TEST_DIGEST"
  assert_contains "$(cat "$log")" "pin ghcr.io/calebhabesh/linewatch-frontend@$TEST_DIGEST"
  assert_not_contains "$(cat "$log")" "linewatch-schedule-assets"

  : > "$log"
  FAKE_RELEASE_LOG="$log" PATH="$bin_dir:$PATH" \
    bash "$ROOT_DIR/scripts/prod-remote-release.sh" "$TEST_SHA" "$checkout" \
      "ghcr.io/calebhabesh/linewatch-frontend@$TEST_DIGEST" \
      "ghcr.io/calebhabesh/linewatch-backend@$TEST_DIGEST" \
      "ghcr.io/calebhabesh/linewatch-postgres@$TEST_DIGEST" \
      "ghcr.io/calebhabesh/linewatch-schedule-assets@$TEST_DIGEST"
  assert_contains "$(cat "$log")" "pin ghcr.io/calebhabesh/linewatch-schedule-assets@$TEST_DIGEST"
}

test_remote_release_rejects_bad_image_before_backup() {
  local temp_dir="$TEST_TMP/remote-release-bad-pin"
  local checkout="$temp_dir/checkout"
  local bin_dir="$temp_dir/bin"
  local log="$temp_dir/release.log"
  local status

  make_fake_remote_release_checkout "$checkout" "$bin_dir"
  set +e
  FAKE_RELEASE_LOG="$log" PATH="$bin_dir:$PATH" \
    bash "$ROOT_DIR/scripts/prod-remote-release.sh" "$TEST_SHA" "$checkout" \
      "ghcr.io/calebhabesh/linewatch-frontend@sha256:bad" \
      "ghcr.io/calebhabesh/linewatch-backend@$TEST_DIGEST" \
      "ghcr.io/calebhabesh/linewatch-postgres@$TEST_DIGEST" >/dev/null 2>&1
  status=$?
  set -e
  assert_equals "$status" "1"
  [[ ! -e "$log" ]] || assert_not_contains "$(cat "$log")" "backup"

  set +e
  FAKE_RELEASE_LOG="$log" PATH="$bin_dir:$PATH" \
    bash "$ROOT_DIR/scripts/prod-remote-release.sh" "$TEST_SHA" "$checkout" \
      "ghcr.io/calebhabesh/linewatch-frontend@$TEST_DIGEST" \
      "ghcr.io/calebhabesh/linewatch-backend@$TEST_DIGEST" \
      "ghcr.io/calebhabesh/linewatch-postgres@$TEST_DIGEST" \
      "ghcr.io/calebhabesh/linewatch-schedule-assets@sha256:bad" >/dev/null 2>&1
  status=$?
  set -e
  assert_equals "$status" "1"
  [[ ! -e "$log" ]] || assert_not_contains "$(cat "$log")" "backup"
}

# Real Git: a live commit, a newer one on main, and production and staging checkouts side by side.
make_rehearsal_setup() {
  local root="$1"
  local work="$root/work"

  mkdir -p "$work/scripts"
  git -C "$work" init -q -b main
  printf '.env.*\ntmp/\n.skip-rehearsal\n' > "$work/.gitignore"
  cat > "$work/scripts/prod-backup-postgres.sh" <<'EOF'
#!/usr/bin/env bash
printf 'backup\n' >> "${FAKE_RELEASE_LOG:?}"
EOF
  cat > "$work/scripts/prod-deploy.sh" <<'EOF'
#!/usr/bin/env bash
printf 'deploy %s\n' "$1" >> "${FAKE_RELEASE_LOG:?}"
EOF
  cat > "$work/scripts/staging-vps.sh" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$*" | sed 's/ghcr.*/<images>/' >> "${FAKE_RELEASE_LOG:?}"
[[ "${FAKE_REHEARSAL_FAIL:-false}" != true ]]
EOF
  chmod +x "$work"/scripts/*.sh
  git -C "$work" add -A
  git -C "$work" -c user.name=t -c user.email=t@example.invalid -c commit.gpgsign=false commit -qm live
  LIVE_SHA="$(git -C "$work" rev-parse HEAD)"
  printf 'new\n' > "$work/added-later.txt"
  git -C "$work" add -A
  git -C "$work" -c user.name=t -c user.email=t@example.invalid -c commit.gpgsign=false commit -qm new
  NEW_SHA="$(git -C "$work" rev-parse HEAD)"

  git clone -q "$work" "$root/app"
  git clone -q "$work" "$root/app-staging"
  git -C "$root/app" checkout -q --detach "$LIVE_SHA"
  git -C "$root/app-staging" checkout -q --detach "$LIVE_SHA"
  touch "$root/app/.env.production" "$root/app/.env.release" "$root/app-staging/.env.staging"
}

run_rehearsed_release() {
  local root="$1"
  local sha="$2"
  local mode="${3:-}"

  FAKE_RELEASE_LOG="$root/release.log" bash "$ROOT_DIR/scripts/prod-remote-release.sh" "$sha" "$root/app" \
    "ghcr.io/calebhabesh/linewatch-frontend@$TEST_DIGEST" \
    "ghcr.io/calebhabesh/linewatch-backend@$TEST_DIGEST" \
    "ghcr.io/calebhabesh/linewatch-postgres@$TEST_DIGEST" \
    "ghcr.io/calebhabesh/linewatch-schedule-assets@$TEST_DIGEST" ${mode:+"$mode"} 2>&1
}

test_remote_release_rehearses_on_staging_first() {
  local root="$TEST_TMP/rehearsal-pass"

  make_rehearsal_setup "$root"
  # A file copied in by hand before it was on main must not block the checkout.
  printf 'copied by hand\n' > "$root/app-staging/added-later.txt"
  run_rehearsed_release "$root" "$NEW_SHA" >/dev/null

  assert_equals "$(cat "$root/release.log")" "$(printf 'rehearse %s <images>\nbackup\ndeploy %s' "$NEW_SHA" "$NEW_SHA")"
  assert_equals "$(git -C "$root/app-staging" rev-parse HEAD)" "$NEW_SHA"
  [[ -f "$root/app-staging/.env.staging" ]] || fail "the staging env file must survive the checkout"
}

test_remote_release_keeps_production_when_the_rehearsal_fails() {
  local root="$TEST_TMP/rehearsal-fail"
  local output
  local status

  make_rehearsal_setup "$root"
  set +e
  output="$(FAKE_REHEARSAL_FAIL=true run_rehearsed_release "$root" "$NEW_SHA")"
  status=$?
  set -e

  assert_equals "$status" "1"
  assert_contains "$output" "Staging rehearsal failed; production was not changed."
  assert_not_contains "$(cat "$root/release.log")" "backup"
  assert_not_contains "$(cat "$root/release.log")" "deploy"
  assert_equals "$(git -C "$root/app" rev-parse HEAD)" "$LIVE_SHA"
}

test_remote_release_skips_the_rehearsal_for_rollbacks_and_on_request() {
  local root="$TEST_TMP/rehearsal-skip"

  make_rehearsal_setup "$root"
  touch "$root/app-staging/.skip-rehearsal"
  assert_contains "$(run_rehearsed_release "$root" "$NEW_SHA")" ".skip-rehearsal exists"
  rm "$root/app-staging/.skip-rehearsal"
  assert_contains "$(run_rehearsed_release "$root" "$LIVE_SHA")" "live release or an earlier one"
  rm "$root/app-staging/.env.staging"
  git -C "$root/app" checkout -q --detach "$LIVE_SHA"
  assert_contains "$(run_rehearsed_release "$root" "$NEW_SHA")" "staging is not set up"
  assert_not_contains "$(cat "$root/release.log")" "rehearse"
}

test_remote_release_staging_modes_never_touch_production() {
  local root="$TEST_TMP/staging-modes"
  local status

  make_rehearsal_setup "$root"
  run_rehearsed_release "$root" "$NEW_SHA" stage >/dev/null
  assert_equals "$(cat "$root/release.log")" "deploy $NEW_SHA <images>"
  assert_equals "$(git -C "$root/app" rev-parse HEAD)" "$LIVE_SHA"

  touch "$root/app-staging/.env.staging-release"
  : > "$root/release.log"
  run_rehearsed_release "$root" "$NEW_SHA" unstage >/dev/null
  assert_equals "$(cat "$root/release.log")" "stop"
  assert_equals "$(git -C "$root/app" rev-parse HEAD)" "$LIVE_SHA"

  # A rollback has nothing to stage, and must not fall through to a production deploy.
  : > "$root/release.log"
  run_rehearsed_release "$root" "$LIVE_SHA" stage >/dev/null
  assert_equals "$(cat "$root/release.log")" ""

  set +e
  run_rehearsed_release "$root" "$NEW_SHA" other >/dev/null
  status=$?
  set -e
  assert_equals "$status" "1"
  assert_equals "$(cat "$root/release.log")" ""
}

test_manifest_verification_covers_schedule_assets() {
  local temp_dir="$TEST_TMP/manifest-schedule-assets"
  local fake_docker="$temp_dir/docker"
  local log="$temp_dir/docker.log"
  local manifest="$temp_dir/release-images.env"
  local output

  mkdir -p "$temp_dir"
  make_fake_release_registry "$fake_docker"
  # A release from before plan 16 (TEST_SHA is not a commit here): three images verify.
  linewatch_write_release_env "$manifest" "ghcr.io/calebhabesh" "$TEST_SHA" \
    "ghcr.io/calebhabesh/linewatch-frontend@$TEST_DIGEST" \
    "ghcr.io/calebhabesh/linewatch-backend@$TEST_DIGEST" \
    "ghcr.io/calebhabesh/linewatch-postgres@$TEST_DIGEST"
  output="$(FAKE_DOCKER_LOG="$log" FAKE_DIGEST="$TEST_DIGEST" FAKE_RELEASE_SHA="$TEST_SHA" \
    DOCKER_BIN="$fake_docker" GITHUB_OUTPUT="$temp_dir/out" \
      "$ROOT_DIR/scripts/prod-verify-release-manifest.sh" "$manifest" "$TEST_SHA")"
  assert_not_contains "$output" "schedule-assets"

  linewatch_write_release_env "$manifest" "ghcr.io/calebhabesh" "$TEST_SHA" \
    "ghcr.io/calebhabesh/linewatch-frontend@$TEST_DIGEST" \
    "ghcr.io/calebhabesh/linewatch-backend@$TEST_DIGEST" \
    "ghcr.io/calebhabesh/linewatch-postgres@$TEST_DIGEST" \
    "ghcr.io/calebhabesh/linewatch-schedule-assets@$TEST_DIGEST"
  : > "$temp_dir/out"
  output="$(FAKE_DOCKER_LOG="$log" FAKE_DIGEST="$TEST_DIGEST" FAKE_RELEASE_SHA="$TEST_SHA" \
    DOCKER_BIN="$fake_docker" GITHUB_OUTPUT="$temp_dir/out" \
      "$ROOT_DIR/scripts/prod-verify-release-manifest.sh" "$manifest" "$TEST_SHA")"
  assert_contains "$output" "Verified ghcr.io/calebhabesh/linewatch-schedule-assets@$TEST_DIGEST"
  assert_contains "$(cat "$temp_dir/out")" "schedule_assets_image=ghcr.io/calebhabesh/linewatch-schedule-assets@$TEST_DIGEST"
}

verify_test_harness
run_test "production Compose requires LINEWATCH_IMAGE_TAG" test_requires_release_image_tag
run_test "production Compose renders immutable release images" test_renders_immutable_release_images
run_test "production Compose renders digest-pinned release images" test_renders_digest_pinned_release_images
run_test "production volume initialization preserves existing volumes" test_initializes_only_missing_external_volumes
run_test "image tags require full lowercase Git SHAs" test_validates_full_lowercase_git_sha
run_test "component image references are deterministic" test_builds_component_image_reference
run_test "release env files round trip normalized values" test_release_file_round_trip
run_test "release env rejects partial or malformed image pins" test_release_env_rejects_partial_or_bad_pins
run_test "release env writes resist temp-file collisions" test_release_file_write_resists_temp_collision
run_test "release env writes reject directory output paths" test_rejects_directory_release_output
run_test "release env writes reject empty output paths" test_rejects_empty_release_output
run_test "release builds require a clean Git worktree" test_requires_clean_git_worktree
run_test "build script targets ARM64 registry images" test_build_script_targets_arm64_registry_images
run_test "one failed image build fails the release" test_one_failed_image_build_fails_the_release
run_test "publisher records and validates the pushed image digests" test_publish_records_and_validates_exact_image_digests
run_test "release builds reuse images whose files did not change" test_build_reuses_images_whose_files_did_not_change
run_test "manifest verification accepts an older image only when its files did not change" test_manifest_verification_accepts_only_unchanged_older_images
run_test "manifest verification rejects the wrong architecture" test_manifest_verification_rejects_wrong_architecture
run_test "manifest verification rejects a changed registry digest" test_manifest_verification_rejects_changed_digest
run_test "Compose wrapper loads both env files" test_compose_wrapper_loads_runtime_and_release_env
run_test "backup retains only the latest verified dump" test_backup_keeps_only_latest_verified_dump
run_test "failed backup preserves the previous dump" test_failed_backup_preserves_previous_dump
run_test "deploy promotes a healthy candidate" test_deploy_promotes_release_after_healthy_start
run_test "deploy records exact image digest pins" test_deploy_promotes_exact_image_pins
run_test "deploy retains the previous tag on failure" test_deploy_keeps_previous_release_after_failed_start
run_test "deploy retains the previous tag when Caddy cannot reload" test_deploy_keeps_previous_release_when_caddy_reload_fails
run_test "deploy leaves the old frontend when the backend does not start" test_deploy_leaves_the_old_frontend_when_the_backend_does_not_start
run_test "deploy remains successful when image cleanup fails" test_deploy_keeps_success_when_image_prune_fails
run_test "remote release backs up before deployment" test_remote_release_backs_up_before_deploy
run_test "remote release stops when backup fails" test_remote_release_stops_after_failed_backup
run_test "remote release stops when checkout status is unavailable" test_remote_release_stops_when_checkout_cannot_be_inspected
run_test "remote release passes the selected image digests" test_remote_release_passes_verified_image_pins
run_test "remote release rejects a bad image before backup" test_remote_release_rejects_bad_image_before_backup
run_test "remote release rehearses on VPS staging first" test_remote_release_rehearses_on_staging_first
run_test "remote release keeps production when the rehearsal fails" test_remote_release_keeps_production_when_the_rehearsal_fails
run_test "remote release staging modes never touch production" test_remote_release_staging_modes_never_touch_production
run_test "remote release skips the rehearsal for rollbacks and on request" test_remote_release_skips_the_rehearsal_for_rollbacks_and_on_request
run_test "manifest verification covers the schedule-assets image when a release has one" test_manifest_verification_covers_schedule_assets

printf '%s tests passed\n' "$TEST_COUNT"

bash "$ROOT_DIR/scripts/tests/prod-ssh-deploy-gate.test.sh"
bash "$ROOT_DIR/scripts/tests/prod-backup-offsite.test.sh"
bash "$ROOT_DIR/scripts/tests/ci-already-tested.test.sh"
bash "$ROOT_DIR/scripts/tests/prod-select-auto-release.test.sh"
bash "$ROOT_DIR/scripts/tests/prod-release-risks.test.sh"
