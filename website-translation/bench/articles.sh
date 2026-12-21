#!/bin/bash
# Keep the key, console and engine records private until the scores arrive.
set -eu
umask 077
export D="$(cd "$(dirname "$0")/.." && pwd)" W="${W:-/Volumes/VLWeb471}"
unset VL_PAGE_PAIR
export VL_NATIVE=1
export TMPDIR="$W/tmp" ARTICLE_INPUT="$D/bench/articles.json"
cd "$D"
test ! -e validation/文章盲測.tsv
test -e "$VL_EXTENSION/manifest.json"
result=$(mktemp -d "$W/tmp/anonymous-XXXXXX")
echo "$result" > "$W/articles-last"
shasum -a 256 -c validation/articles-before.txt > "$result/before"
shasum -a 256 "$VL_EXTENSION"/reader/{content.js,content.css} "$VL_EXTENSION"/{reader-background,translation-policy}.mjs "$VL_APP_BIN" "$(dirname "$VL_APP_BIN")/../Resources/app.asar" "$(dirname "$VL_APP_BIN")/../Resources/bridge-scripts/bin/plamo-page" > "$result/frozen"
for engine in sak vl; do
 bash "$D/bench/run.sh" "$result/$engine" "$engine" articles > "$result/$engine.log" 2>&1
done
shasum -a 256 -c validation/articles-before.txt "$result/frozen" > "$result/verified"
python3 bench/blind.py "$ARTICLE_INPUT" "$result" "$D/validation/文章盲測.tsv"
shasum -a 256 validation/文章盲測.tsv > validation/文章匿名表雜湊.txt
