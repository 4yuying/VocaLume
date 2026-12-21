#!/bin/bash
# Keep the key, console and engine records private until the scores arrive.
set -eu
umask 077
export D="$(cd "$(dirname "$0")/.." && pwd)" W="${W:-/Volumes/VLWeb471}" NAME_PACKET=1
export TMPDIR="$W/tmp" BLIND_INPUT="$D/bench/names-input.json"
cd "$D"
test ! -e validation/姓名盲測.tsv
test -e "$VL_EXTENSION/manifest.json"
result=$(mktemp -d "$W/tmp/anonymous-XXXXXX")
echo "$result" > "$W/names-last"
shasum -a 256 -c validation/names-before.txt > "$result/before"
shasum -a 256 "$VL_EXTENSION"/reader/{content.js,content.css} "$VL_EXTENSION/reader-background.mjs" > "$result/frozen"
for engine in sak vl; do
 bash "$D/bench/run.sh" "$result/$engine" "$engine" blind > "$result/$engine.log" 2>&1
done
shasum -a 256 -c validation/names-before.txt "$result/frozen" > "$result/verified"
python3 bench/blind.py "$BLIND_INPUT" "$result" "$D/validation/姓名盲測.tsv"
shasum -a 256 validation/姓名盲測.tsv > validation/姓名匿名表雜湊.txt
