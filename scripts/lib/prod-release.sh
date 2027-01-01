#!/usr/bin/env bash

# On images that later releases may reuse: linewatch_image_inputs_id of the commit that built it.
LINEWATCH_INPUTS_LABEL=ca.linewatchto.image.inputs

linewatch_die() {
  printf 'Error: %s\n' "$*" >&2
  return 1
}

linewatch_validate_image_tag() {
  local tag="${1-}"

  if [[ ! "$tag" =~ ^[0-9a-f]{40}$ ]]; then
    linewatch_die "image tag must be a full 40-character lowercase Git SHA"
    return 1
  fi
}

linewatch_normalize_registry() {
  local registry="${1-}"

  while [[ "$registry" == */ ]]; do
    registry="${registry%/}"
  done

  if [[ -z "$registry" ]]; then
    linewatch_die "image registry cannot be empty"
    return 1
  fi

  printf '%s\n' "$registry"
}

linewatch_image_ref() {
  local registry
  local component="${2-}"
  local tag="${3-}"

  registry="$(linewatch_normalize_registry "${1-}")" || return 1

  case "$component" in
    frontend|backend|postgres|schedule-assets) ;;
    *)
      linewatch_die "unsupported image component: $component"
      return 1
      ;;
  esac

  linewatch_validate_image_tag "$tag" || return 1
  printf '%s/linewatch-%s:%s\n' "$registry" "$component" "$tag"
}

linewatch_validate_pinned_image() {
  local registry
  local component="${2-}"
  local image="${3-}"
  local prefix
  local digest

  registry="$(linewatch_normalize_registry "${1-}")" || return 1
  case "$component" in
    frontend|backend|postgres|schedule-assets) ;;
    *) linewatch_die "unsupported image component: $component"; return 1 ;;
  esac
  prefix="$registry/linewatch-$component@"
  if [[ "$image" != "$prefix"* ]]; then
    linewatch_die "invalid pinned $component image reference"
    return 1
  fi
  digest="${image#"$prefix"}"
  if [[ ! "$digest" =~ ^sha256:[0-9a-f]{64}$ ]]; then
    linewatch_die "invalid pinned $component image digest"
    return 1
  fi
}

# The files an image is built from at a commit: its Dockerfile, .dockerignore and what the Dockerfile
# copies in (a glob counts as its whole directory). prod-build-push.sh builds from exactly these, so
# a file missed here fails the build instead of leaving an old image in service.
linewatch_image_input_paths() {
  local repo="${1-}" sha="${2-}" component="${3-}" dockerfile

  case "$component" in
    backend) dockerfile=backend/Dockerfile ;;
    postgres) dockerfile=infra/postgres/Dockerfile ;;
    schedule-assets) dockerfile=services/schedule-assets/Dockerfile ;;
    # The frontend has its release compiled in, so every release needs its own.
    *) return 1 ;;
  esac
  git -C "$repo" cat-file -e "$sha:$dockerfile" 2>/dev/null || return 1
  printf '%s\n' "$dockerfile" .dockerignore
  git -C "$repo" show "$sha:$dockerfile" | awk '
    $1 == "COPY" && !/ --from=/ {
      for (i = 2; i < NF; i++) if ($i !~ /^--/) {
        sub(/[^\/]*\*.*$/, "", $i)
        print ($i == "" ? "." : $i)
      }
    }'
}

# Identifies the content of those files. Two commits with the same ID build the same image.
linewatch_image_inputs_id() {
  local repo="${1-}" sha="${2-}" component="${3-}" paths files

  paths="$(linewatch_image_input_paths "$repo" "$sha" "$component")" || return 1
  mapfile -t paths <<< "$paths"
  files="$(git -C "$repo" ls-tree -r --full-tree "$sha" -- "${paths[@]}")" || return 1
  [[ -n "$files" ]] || return 1
  sha256sum <<< "$files" | cut -d ' ' -f 1
}

linewatch_require_clean_worktree() {
  local repo="${1-}"
  local status

  status="$(git -C "$repo" status --porcelain)" || return 1
  if [[ -n "$status" ]]; then
    printf '%s\n' "$status" >&2
    linewatch_die "release builds require a clean Git worktree"
    return 1
  fi
}

linewatch_write_release_env() {
  local output="${1-}"
  local registry
  local tag="${3-}"
  local frontend_image="${4-}"
  local backend_image="${5-}"
  local postgres_image="${6-}"
  # Optional: releases before plan 16 have no schedule-assets image.
  local schedule_assets_image="${7-}"
  local parent
  local basename
  local temp
  local old_umask

  registry="$(linewatch_normalize_registry "${2-}")" || return 1
  linewatch_validate_image_tag "$tag" || return 1
  if [[ -n "$frontend_image" || -n "$backend_image" || -n "$postgres_image" ]]; then
    if [[ -z "$frontend_image" || -z "$backend_image" || -z "$postgres_image" ]]; then
      linewatch_die "all three pinned image references are required together"
      return 1
    fi
    linewatch_validate_pinned_image "$registry" frontend "$frontend_image" || return 1
    linewatch_validate_pinned_image "$registry" backend "$backend_image" || return 1
    linewatch_validate_pinned_image "$registry" postgres "$postgres_image" || return 1
  fi
  if [[ -n "$schedule_assets_image" ]]; then
    if [[ -z "$frontend_image" ]]; then
      linewatch_die "a pinned schedule-assets image needs the other pinned images"
      return 1
    fi
    linewatch_validate_pinned_image "$registry" schedule-assets "$schedule_assets_image" || return 1
  fi

  if [[ -z "$output" ]]; then
    linewatch_die "release env output path cannot be empty"
    return 1
  fi

  basename="${output##*/}"
  if [[ -z "$basename" ]]; then
    linewatch_die "release env output basename cannot be empty"
    return 1
  fi

  if [[ -d "$output" ]]; then
    linewatch_die "release env output path cannot be a directory: $output"
    return 1
  fi

  if [[ "$output" == */* ]]; then
    parent="${output%/*}"
    if [[ -z "$parent" ]]; then
      parent="/"
    fi
  else
    parent="."
  fi

  old_umask="$(umask)"
  umask 077

  if ! temp="$(mktemp "$parent/.${basename}.tmp.XXXXXX")"; then
    umask "$old_umask"
    return 1
  fi

  if ! chmod 0600 "$temp"; then
    umask "$old_umask"
    rm -f -- "$temp" || true
    return 1
  fi

  if ! {
    printf 'LINEWATCH_IMAGE_REGISTRY=%s\nLINEWATCH_IMAGE_TAG=%s\n' "$registry" "$tag"
    if [[ -n "$frontend_image" ]]; then
      printf 'LINEWATCH_FRONTEND_IMAGE=%s\nLINEWATCH_BACKEND_IMAGE=%s\nLINEWATCH_POSTGRES_IMAGE=%s\n' \
        "$frontend_image" "$backend_image" "$postgres_image"
    fi
    if [[ -n "$schedule_assets_image" ]]; then
      printf 'LINEWATCH_SCHEDULE_ASSETS_IMAGE=%s\n' "$schedule_assets_image"
    fi
  } > "$temp"; then
    umask "$old_umask"
    rm -f -- "$temp" || true
    return 1
  fi

  if ! mv -T -- "$temp" "$output"; then
    umask "$old_umask"
    rm -f -- "$temp" || true
    return 1
  fi

  umask "$old_umask"
}

linewatch_read_release_value() {
  local file="${1-}"
  local key="${2-}"

  if [[ ! -f "$file" ]]; then
    return 1
  fi
  if [[ ! "$key" =~ ^[A-Z_][A-Z0-9_]*$ ]]; then
    linewatch_die "invalid release env key: $key"
    return 1
  fi

  sed -n "s/^${key}=//p" "$file" | tail -n 1
}

linewatch_compose() {
  local root_dir="${LINEWATCH_ROOT_DIR-}"
  local prod_env
  local release_env
  local compose_file
  # Keep production resources aligned with the canonical repository and VPS directory name.
  local compose_project="${LINEWATCH_PROD_COMPOSE_PROJECT:-linewatchto}"
  local docker_bin="${DOCKER_BIN:-docker}"

  if [[ -z "$root_dir" ]]; then
    linewatch_die "LINEWATCH_ROOT_DIR is required"
    return 1
  fi

  prod_env="${LINEWATCH_PROD_ENV_FILE:-$root_dir/.env.production}"
  release_env="${LINEWATCH_RELEASE_ENV_FILE:-$root_dir/.env.release}"
  compose_file="${LINEWATCH_PROD_COMPOSE_FILE:-$root_dir/docker-compose.prod.yml}"

  if [[ ! -f "$prod_env" ]]; then
    linewatch_die "missing production env file: $prod_env"
    return 1
  fi
  if [[ ! -f "$release_env" ]]; then
    linewatch_die "missing release env file: $release_env"
    return 1
  fi

  LINEWATCH_PROD_ENV_FILE="$prod_env" \
    "$docker_bin" compose \
      --project-name "$compose_project" \
      --env-file "$prod_env" \
      --env-file "$release_env" \
      -f "$compose_file" \
      "$@"
}
