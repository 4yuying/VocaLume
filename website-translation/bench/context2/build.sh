set -eu
test "$W" = /Volumes/VLWeb471
test "$TMPDIR" = "$W/tmp"
python3 -B "$D/bench/context2/customize.py"
cd "$W/study-context"
export HOME="$PWD/home" CFFIXED_USER_HOME="$PWD/home"
test ! -e lab-study
cd desktop-app
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.node.json --tsBuildInfoFile ../logs/node.tsbuildinfo > ../logs/ts.log 2>&1
node scripts/build-app.cjs > ../logs/build.log 2>&1
cd ..
for f in background.js reader-background.mjs reader/content.js reader/text-tools.js; do
 node --check "extension/$f"
 cp "extension/$f" "study/extension/$f"
done
bash "$D/bench/package-page.sh" study
