#!/bin/bash
set -eu
q="$W/quality-dev"
cd "$q"
test ! -e "$1"
cp -n "$D/bench/pack-local.cjs" .
test -e runtime || ln -s "$W/web-candidate9/candidate" runtime
(cd desktop-app; node scripts/build-app.cjs > "$q/build-$1.log" 2>&1)
cp -cR "$W/web-candidate9/candidate" "$1"
for f in background.js reader-background.mjs reader/content.js reader/text-tools.js;do cp "extension/$f" "$1/extension/$f";done
bash "$D/bench/package-page.sh" "$1"
