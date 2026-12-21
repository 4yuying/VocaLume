#!/bin/bash
set -eu
unset VL_PAGE_PAIR
export VL_NATIVE=1 VL_FUNCTIONAL=1
for build in "$@";do
 if [[ "$build" == candidate ]]; then base="$W/web-candidate9";else base="$W/quality-dev";fi
 export VL_APP_BIN="$base/$build/VocaLume.app/Contents/MacOS/VocaLume"
 export VL_EXTENSION="$base/$build/extension"
 label="heading-$build"
 test ! -e "validation/$label.json"
 bash bench/run.sh "$label" vl headings >"validation/$label.log" 2>&1 || { tail -8 "validation/$label.log";exit 1; }
 tail -8 "validation/$label.log"
done
