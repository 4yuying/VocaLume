#!/bin/bash
set -eu
export D="$(cd "$(dirname "$0")/.." && pwd)" W="${W:-/Volumes/VLWeb471}"
export B="$D/../VocaLume-4.7.1" TMPDIR="$W/tmp"
export VL_APP_BIN="${VL_APP_BIN:-$B/release/mac-arm64/VocaLume.app/Contents/MacOS/VocaLume}"
export VL_EXTENSION="${VL_EXTENSION:-$D/release/extension}"
cd "$W"
dest="$D/validation/$1.json"
if [[ "$3" == blind || "$3" == articles || "$3" == blind3 ]]; then
  case "$1" in "$W/tmp/anonymous-"*/*) dest="$1.json";; *) exit 1;; esac
fi
node --preserve-symlinks-main bench/run.mjs "$dest" "$2" "$3"
