#!/usr/bin/env bash
# review-panel scope: deterministic diff scoping + per-lens cluster detection.
#
# Prints, for the chosen git range:
#   1. the changed + untracked file list
#   2. git diff --stat
#   3. one line per lens: "<LENS>  HIT|-  <matched paths...>"
# The caller routes reviewers off the HIT lines — no eyeballing, reproducible.
#
# Usage:
#   scope.sh                 # working tree vs HEAD (unstaged+staged) + untracked
#   scope.sh --staged        # staged only (git diff --cached)
#   scope.sh <range|branch>  # e.g. HEAD~3, main, origin/main...HEAD
set -euo pipefail

MODE="worktree"
RANGE=""
case "${1:-}" in
  "")          MODE="worktree" ;;
  --staged)    MODE="staged" ;;
  -h|--help)   echo "usage: $0 [--staged | <range|branch>]"; exit 0 ;;
  *)           MODE="range"; RANGE="$1" ;;
esac

if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "error: not inside a git repository" >&2
  exit 2
fi

# --- collect the changed file list -------------------------------------------
case "$MODE" in
  worktree)
    FILES="$( { git diff --name-only HEAD; \
                git ls-files --others --exclude-standard; } | sort -u )"
    STAT="$(git diff --stat HEAD)"
    SCOPE_LABEL="working tree vs HEAD (+ untracked)"
    ;;
  staged)
    FILES="$(git diff --cached --name-only | sort -u)"
    STAT="$(git diff --cached --stat)"
    SCOPE_LABEL="staged (git diff --cached)"
    ;;
  range)
    FILES="$(git diff --name-only "$RANGE" | sort -u)"
    STAT="$(git diff --stat "$RANGE")"
    SCOPE_LABEL="range: $RANGE"
    ;;
esac

FILE_COUNT="$(printf '%s\n' "$FILES" | sed '/^$/d' | wc -l | tr -d ' ')"

echo "=== review-panel scope ==="
echo "scope: $SCOPE_LABEL"
echo "files changed: $FILE_COUNT"
echo
echo "=== files ==="
printf '%s\n' "$FILES" | sed '/^$/d'
echo
echo "=== diff --stat ==="
printf '%s\n' "$STAT"
echo
echo "=== lenses ==="

# --- lens signal detection ---------------------------------------------------
# Each lens: a name and an extended-regex over file paths. Correctness is
# always emitted as HIT (whole-diff baseline). To add a lens: add one entry.
emit_lens() {
  local name="$1" regex="$2"
  local matched
  matched="$(printf '%s\n' "$FILES" | sed '/^$/d' | grep -iE "$regex" || true)"
  if [[ -n "$matched" ]]; then
    echo "$name  HIT"
    printf '%s\n' "$matched" | sed 's/^/    /'
  else
    echo "$name  -"
  fi
}

echo "correctness  HIT  (always on — whole diff)"
emit_lens "i18n"      'i18n|locale|translation|messages|/lang/|\.po$|\.ftl$|\.xliff$|/(content|pages|src)/[a-z]{2}(-[a-z]{2})?/'
emit_lens "perf"      'video|image|media|prefetch|preload|lazy|precache|service-?worker|\.(webm|mp4|avif|webp|woff2?)$|bundle|chunk'
emit_lens "a11y"      '\.(astro|tsx|jsx|vue|svelte|css|scss|sass|less|html)$'
emit_lens "build"     'package\.json|(package-lock|bun\.lockb?|pnpm-lock|yarn\.lock)|\.config\.|^\.github/|lefthook|husky|Dockerfile|docker-compose|turbo\.json|justfile|[Mm]akefile|scripts/(check|gate|run-gates)'
emit_lens "security"  'package\.json|(package-lock|bun\.lockb?|pnpm-lock|yarn\.lock)|auth|crypto|secret|\.env|token|password|credential|session'

echo
echo "=== end ==="
