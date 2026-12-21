#!/bin/bash
set -eu
test "$W" = /Volumes/VLWeb471
test "$TMPDIR" = "$W/tmp"
q="$W/study-context"
mkdir "$q" "$q/desktop-app" "$q/desktop-app/node_modules" "$q/home" "$q/logs"
cd "$W/quality-dev"
for file in desktop-app/*; do
 case "$file" in desktop-app/node_modules|desktop-app/out) continue;; esac
 cp -cR "$file" "$q/$file"
done
for file in desktop-app/node_modules/* desktop-app/node_modules/.bin;do
 ln -s "$PWD/$file" "$q/$file"
done
cp -cR extension "$q/extension"
cp -cR heading1 "$q/study"
ln -s "$W/web-candidate9/candidate" "$q/runtime"
cp "$D/bench/pack-local.cjs" "$q/"
test -e "$q/desktop-app/node_modules/electron-vite/bin/electron-vite.js"
echo 'Independent copy ready'
