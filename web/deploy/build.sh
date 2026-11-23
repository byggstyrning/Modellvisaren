#!/usr/bin/env bash
# build.sh: builds the viewer library and the web version from this checkout, in Docker.
#
# MV_COMMIT names the build (the site's folder a/<version>-<commit>/); without it, the
# commit checked out, with "-dirty<time>" when viewer/, web/ or version.txt have changes
# not committed, so two different builds never share a folder.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/../.." && pwd)"

if [ -z "${MV_COMMIT:-}" ]; then
  MV_COMMIT="$(git -C "$repo" rev-parse --short=7 HEAD)"
  if [ -n "$(git -C "$repo" status --porcelain -- viewer web version.txt ios)" ]; then
    MV_COMMIT="$MV_COMMIT-dirty$(date -u +%Y%m%d%H%M%S)"
  fi
fi
export MV_COMMIT

# npm ci again only when the lockfile changed since the last install here.
lock="$(sha256sum "$repo/viewer/package-lock.json" | cut -d' ' -f1)"
stamp="$repo/viewer/node_modules/.lock-sha256"
if [ "$(cat "$stamp" 2>/dev/null || true)" != "$lock" ]; then
  MV_NET=bridge "$here/node.sh" viewer npm ci --no-audit --no-fund
  echo "$lock" > "$stamp"
fi
"$here/node.sh" viewer node build.mjs --lib > /dev/null
"$here/node.sh" web node build.mjs
