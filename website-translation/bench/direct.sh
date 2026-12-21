#!/bin/bash
# Read-only test against the separate live advanced build.
set -eu
export D="$(cd "$(dirname "$0")/.." && pwd)" W="${W:-/Volumes/VLWeb471}" TMPDIR="${W:-/Volumes/VLWeb471}/tmp"
base="$D/../VocaLume-4.7.1/直播進階版/release"
export VL_APP_BIN="$base/mac-arm64/VocaLume.app/Contents/MacOS/VocaLume"
test -x "$VL_APP_BIN"
test ! -e "$D/validation/$1.json"
test ! -e "$D/validation/$1-app.sha256"
test "$(memory_pressure -Q |tail -1 |grep -o '[0-9]*%$'|tr -d %)" -gt 20
cd "$base"
grep -E 'Contents/(Info.plist|MacOS/VocaLume|Resources/(app.asar|bridge-scripts/bin/plamo-metal))$' App-SHA256SUMS.txt > "$D/validation/$1-app.sha256"
test "$(wc -l <"$D/validation/$1-app.sha256" |tr -d ' ')" = 4
shasum -a 256 -c "$D/validation/$1-app.sha256"
export VL_REPLAY_SET=1 BLIND_INPUT="$D/bench/blind-input.json"
PILOT_AUDIT=1 bash "$D/bench/run.sh" "$1" vl speed
shasum -a 256 -c "$D/validation/$1-app.sha256"
