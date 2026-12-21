#!/bin/bash
set -eu
export D="$(cd "$(dirname "$0")/.." && pwd)" W="${W:-/Volumes/VLWeb471}"
export TMPDIR="$W/tmp"
cd "$W"
while [[ -f "$W/holdPilot" ]]; do sleep 2; done
echo "70891ec70dc7ab4205745a38307867c2881b99239f20327927633abfe4bc9ec6  $HOME/Library/Application Support/live-translate/models/gguf/plamo-3-translate-0.8b-Q4_K_M.gguf" | shasum -a 256 -c -
test "$(memory_pressure -Q |tail -1 |grep -o '[0-9]*%$'|tr -d %)" -gt 20
VL_EXTENSION=$(node --preserve-symlinks-main bench/pilot-build.mjs)
export VL_EXTENSION
bash "$D/bench/run.sh" "$1" pilot "${2:-speed}"
