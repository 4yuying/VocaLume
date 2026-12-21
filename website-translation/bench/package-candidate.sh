#!/bin/bash
set -eu
export W="${W:-/Volumes/VLWeb471}" TMPDIR="${W:-/Volumes/VLWeb471}/tmp"
export CLANG_MODULE_CACHE_PATH="$TMPDIR/clang-web" npm_config_cache="$W/npm"
export D="$(cd "$(dirname "$0")/.." && pwd)"
cd "$W/web-candidate9"
unset VL_PAGE_PAIR
tag="$1"
test ! -e "$tag"
(cd desktop-app; node_modules/.bin/tsc --noEmit -p tsconfig.node.json --tsBuildInfoFile "$W/tmp/page2.tsbuildinfo"; node scripts/build-app.cjs >"../build-$tag.log" 2>&1)
cp -cR runtime "$tag"
res="$PWD/$tag/VocaLume.app/Contents/Resources"
node desktop-app/scripts/build-plamo-metal.cjs "$res"
for f in background.js reader-background.mjs reader/content.js translation-policy.mjs; do cp "extension/$f" "$tag/extension/$f"; done
bash package-page.sh "$tag"
for f in plamo-metal plamo-page; do
 test -x "$res/bridge-scripts/bin/$f"
 file "$res/bridge-scripts/bin/$f"
done
shasum -a 256 "$res/bridge-scripts/bin/plamo-metal" "$res/bridge-scripts/bin/plamo-page" "$tag/extension"/{background.js,reader-background.mjs,reader/content.js,translation-policy.mjs}
