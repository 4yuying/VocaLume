#!/bin/bash
set -eu
export D="$(cd "$(dirname "$0")/.." && pwd)" W="${W:-/Volumes/VLWeb471}"
export TMPDIR="$W/tmp"
cd "$D"
export VL_APP_BIN="$W/web-candidate9/$1/VocaLume.app/Contents/MacOS/VocaLume"
export VL_EXTENSION="$W/web-candidate9/$1/extension"
if [[ "$2" == auto ]]; then unset VL_PAGE_PAIR; else export VL_PAGE_PAIR="$2";fi
export BLIND_INPUT="$D/bench/blind-input.json"
test ! -e "validation/$3.json"
test -x "$VL_APP_BIN";test -f "$VL_EXTENSION/manifest.json"
bash bench/run.sh "$3" vl "$4" > "validation/$3.log" 2>&1 || { tail -15 "validation/$3.log"; exit 1; }
tail -16 "validation/$3.log"
