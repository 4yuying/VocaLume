#!/bin/bash
# Serial A/B using packaged extensions and the direct desktop decoder.
set -eu
export D="$(cd "$(dirname "$0")/.." && pwd)" W="${W:-/Volumes/VLWeb471}"
export TMPDIR="$W/tmp" B="$D/../VocaLume-4.7.1"
cd "$D"
export VL_EXTENSION="${VL_EXTENSION:-$(python3 -c "import json;print(json.load(open('validation/pack8.json'))['testPath'])")}"
base="$B/直播進階版/release"
export VL_APP_BIN="$base/mac-arm64/VocaLume.app/Contents/MacOS/VocaLume"
OUT="${OUT:-$W/tmp/finalab}"
mkdir -p "$OUT"
test -x "$VL_APP_BIN"; test -e "$VL_EXTENSION/manifest.json"
grep -E 'Contents/(Info.plist|MacOS/VocaLume|Resources/(app.asar|bridge-scripts/bin/plamo-metal))$' "$base/App-SHA256SUMS.txt" > "$OUT/desktop.sha256"
test "$(wc -l <"$OUT/desktop.sha256" |tr -d ' ')" = 4
(cd "$base"; shasum -a 256 -c "$OUT/desktop.sha256")
for label in "$@"; do
 test ! -e "validation/$label.json"
 bash bench/quiet.sh
 unset QUIET_FIRST
 date; echo "Start $label"
 case "$label" in
   names) bash bench/names.sh; date; continue;;
   S*) kind=sak;;
   V*) kind=vl;;
   *) exit 2;;
 esac
 unset PILOT_AUDIT VL_REPLAY_SET BLIND_INPUT VL_REAL_LAYOUT SHOTS
 case "$label" in
  S11|V11) export VL_REAL_LAYOUT=1 SHOTS=1;;
 esac
 if [[ "$label" = V11 ]]; then
  export PILOT_AUDIT=1 VL_REPLAY_SET=1 BLIND_INPUT="$D/bench/blind-input.json"
 fi
 bash bench/run.sh "$label" "$kind" speed > "$OUT/$label.log" 2>&1 || { tail -12 "$OUT/$label.log"; exit 1; }
 cp -n "$OUT/$label.log" validation/
 tail -10 "$OUT/$label.log"
 if [[ "$kind" == vl ]]; then
  grep 'Model loaded.*decoder=direct' "$OUT/$label.log"
  test "$(grep -c 'Model loaded' "$OUT/$label.log")" -eq 1
 fi
 date
done
(cd "$base"; shasum -a 256 -c "$OUT/desktop.sha256")
