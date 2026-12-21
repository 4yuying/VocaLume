#!/bin/bash
# Inputs stay local. Keep the scoring packet separate from raw engine records.
set -eu
umask 077
export D="$(cd "$(dirname "$0")/.." && pwd)" W="${W:-/Volumes/VLWeb471}" BLIND_INPUT="$1"
export TMPDIR="$W/tmp"
test -f "$BLIND_INPUT"
test ! -e "$D/validation/匿名評分.tsv" || { echo 'Use a separate test copy without an existing score packet.' >&2; exit 1; }
result=$(mktemp -d "$W/tmp/anonymous-XXXXXX")
echo "$result" > "$W/blind-last"
shasum -a 256 "$BLIND_INPUT" "$D/網站翻譯-4.7.1.patch" > "$result/before.sha256"
for engine in sak vl; do
 bash "$D/bench/run.sh" "$result/$engine" "$engine" blind > "$result/$engine.log" 2>&1
done
shasum -a 256 -c "$result/before.sha256" > "$result/verified"
python3 "$D/bench/blind.py" "$BLIND_INPUT" "$result" "$D/validation/匿名評分.tsv"
