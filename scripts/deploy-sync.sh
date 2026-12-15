#!/usr/bin/env bash
# Deploy-time anchor initialization: run immediately after deploying a site
# so every page is anchored before the first visitor arrives.
#
# Usage:
#   scripts/deploy-sync.sh <sitemap-or-feed> [container-permlink] [extra hivequs-sync args...]
#
# Required env:
#   HIVEQUS_POSTING_KEY   Posting WIF (Active/Owner keys abort with exit code 2)
#   HIVEQUS_AUTHOR        Site owner's Hive account (e.g. myblog)
#
# Optional env:
#   HIVEQUS_CONTAINER     Container permlink override (O-5). Precedence:
#                         arg 2 -> HIVEQUS_CONTAINER -> hivequs-container-<UTC year>.
#                         Set it in CI so a deploy spanning the Dec 31 -> Jan 1
#                         UTC rollover keeps writing to the intended shard.
#
# Idempotent: already-anchored URLs are skipped by the chain diff.
set -euo pipefail

SITEMAP="${1:?usage: deploy-sync.sh <sitemap> [container-permlink] [extra args...]}"
# A flag as the 2nd argument (e.g. --dry-run) must not be eaten as the container.
case "${2:-}" in
  --*) CONTAINER="${HIVEQUS_CONTAINER:-hivequs-container-$(date -u +%Y)}" ;;
  *)   CONTAINER="${2:-${HIVEQUS_CONTAINER:-hivequs-container-$(date -u +%Y)}}" ;;
esac

# Forward only the extra args (if any). The 1-arg case must shift the sitemap
# too, otherwise it is passed a second time as a stray positional argument.
case "${2:-}" in
  --*) shift 1 ;;   # only the sitemap was positional; keep flags
  *)   if [ "$#" -ge 2 ]; then shift 2; else shift 1; fi ;;
esac

: "${HIVEQUS_AUTHOR:?HIVEQUS_AUTHOR is required (site owner Hive account)}"
: "${HIVEQUS_POSTING_KEY:?HIVEQUS_POSTING_KEY is required}"

REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"

# Resolve a relative sitemap/feed path BEFORE changing directory, so the script
# works when invoked from a site repo outside REPO_DIR.
if ! printf '%s' "$SITEMAP" | grep -qE '^https?://'; then
  if [ ! -f "$SITEMAP" ]; then
    echo "[deploy-sync] ERROR: source not found: $SITEMAP" >&2
    exit 1
  fi
  case "$SITEMAP" in
    /*) ;;
    *) SITEMAP="$(cd "$(dirname "$SITEMAP")" && pwd)/$(basename "$SITEMAP")" ;;
  esac
fi

echo "[deploy-sync] author=@${HIVEQUS_AUTHOR} container=${CONTAINER} source=${SITEMAP}"
cd "$REPO_DIR"
exec npx tsx cli/hivequs-sync.ts sync \
  --author "$HIVEQUS_AUTHOR" \
  --container "$CONTAINER" \
  --source "$SITEMAP" \
  "$@"