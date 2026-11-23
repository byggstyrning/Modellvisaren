#!/usr/bin/env bash
# deploy.sh [--no-test]: builds this checkout and puts it live on this machine.
#
#   1. build.sh: the viewer library and the web version
#   2. test.sh unit (skip with --no-test)
#   3. the site into /srv/modellvisaren/site (publish-site.mjs: the new version beside the
#      old ones, the top files swapped by renames)
#   4. the server's image, and the service (re)started with it (compose.yaml)
#   5. check.sh: the live site answers as it should
#
# Models live in /srv/modellvisaren/data and are never touched by a deploy.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
. "$here/images.env"
tests=1
for arg in "$@"; do
  case "$arg" in
    --no-test) tests=0 ;;
    *) echo "deploy.sh [--no-test]" >&2; exit 2 ;;
  esac
done

MV_COMMIT="${MV_COMMIT:-$(git -C "$repo" rev-parse --short=7 HEAD)}"
if [ -n "$(git -C "$repo" status --porcelain -- viewer web version.txt ios)" ] && [[ "$MV_COMMIT" != *-dirty* ]]; then
  MV_COMMIT="$MV_COMMIT-dirty$(date -u +%Y%m%d%H%M%S)"
fi
export MV_COMMIT
export MV_VERSION="$(tr -d '\r\n' < "$repo/version.txt")-$MV_COMMIT"
export MV_TAG="$MV_VERSION"

"$here/build.sh"
if [ "$tests" = 1 ]; then
  "$here/test.sh" unit
fi

install -d -m 755 /srv/modellvisaren /srv/modellvisaren/site
install -d -m 750 -o 1000 -g 1000 /srv/modellvisaren/data
node "$here/publish-site.mjs" "$repo/web/dist" /srv/modellvisaren/site

docker build -q -t "modellvisaren-web:$MV_TAG" --build-arg "NODE_IMAGE=$NODE_IMAGE" -f "$here/Dockerfile" "$repo/web" > /dev/null
docker compose -f "$here/compose.yaml" up -d --remove-orphans
# Older images of the server, all but the three newest.
docker image ls --format '{{.Tag}}' modellvisaren-web | sort -r | tail -n +4 | sed 's/^/modellvisaren-web:/' | xargs -r docker image rm > /dev/null 2>&1 || true
"$here/check.sh" "$MV_VERSION"
