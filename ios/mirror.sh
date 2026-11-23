#!/usr/bin/env bash
# mirror.sh: pushes ios/ (as it is in the working tree) to the private mirror on GitHub,
# whose workflow (.github/workflows/check.yml) builds the app on a Mac, and waits for it.
#
# The mirror is VilhelmH-git/Modellvisaren-ios, private: GitHub Actions is refused on the
# byggstyrning organisation for billing, a personal account's private repository is not.
# Exit status: the check's.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/.." && pwd)"
mirror="${MV_IOS_MIRROR:-VilhelmH-git/Modellvisaren-ios}"
work="${MV_IOS_MIRROR_DIR:-/tmp/modellvisaren-ios-mirror}"

if [ ! -d "$work/.git" ]; then
  rm -rf "$work"
  git clone -q "git@github.com:$mirror.git" "$work" 2>/dev/null || {
    git init -q -b main "$work"
    git -C "$work" remote add origin "git@github.com:$mirror.git"
  }
fi
git -C "$work" fetch -q origin 2>/dev/null && git -C "$work" reset -q --hard origin/main 2>/dev/null || true
find "$work" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
tar -C "$here" --exclude=.build --exclude=.swiftpm -cf - . | tar -C "$work" -xf -

source="$(git -C "$repo" rev-parse --short=7 HEAD)$(git -C "$repo" diff --quiet HEAD -- ios || echo '-dirty')"
git -C "$work" add -A
if git -C "$work" diff --cached --quiet; then
  echo "ios/ is unchanged since the last push: the check already ran on it"
else
  git -C "$work" -c user.name="$(git -C "$repo" config user.name)" -c user.email="$(git -C "$repo" config user.email)" \
    commit -q -m "ios/ at Modellvisaren $source"
  git -C "$work" push -q origin HEAD:main
fi
sha="$(git -C "$work" rev-parse HEAD)"
echo "mirror $mirror at ${sha:0:7} (Modellvisaren $source)"

for i in $(seq 1 30); do
  run="$(gh run list -R "$mirror" --commit "$sha" --json databaseId --jq '.[0].databaseId' 2>/dev/null || true)"
  [ -n "$run" ] && break
  sleep 4
done
[ -n "${run:-}" ] || { echo "no run started for ${sha:0:7}"; exit 1; }
echo "run https://github.com/$mirror/actions/runs/$run"
gh run watch "$run" -R "$mirror" --exit-status --interval 15 > /dev/null && status=0 || status=$?
gh run view "$run" -R "$mirror" --log-failed 2>/dev/null | tail -n 80 || true
gh run view "$run" -R "$mirror" | tail -n 20
exit $status
