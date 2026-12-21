#!/bin/bash
set -eu
export OPTIONAL_LAYOUT=1 REVISION=1
for mode in "$@";do
 export VL_EXTENSION="$W/layout-dev/$mode/extension"
 label="spacing-full-$mode"
 test ! -e "$D/validation/$label.json"
 cd "$W"
 log="$D/validation/$label.log"
 node --preserve-symlinks-main bench/replay-geometry.mjs > "$log" 2>&1 || { tail -15 "$log";exit 1; }
 report=$(head -1 "$log")
 cp "$report" "$D/validation/$label.json"
 for w in 390 1140;do cp "${report%.json}-reader$w.png" "$D/validation/$label-$w.png";done
 grep base "$log"|cut -c1-110
done
