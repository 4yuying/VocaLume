#!/bin/bash
set -eu
export D="$(cd "$(dirname "$0")/.." && pwd)" W="${W:-/Volumes/VLWeb471}"
export M="$HOME/Library/Application Support/live-translate/models/gguf/plamo-3-translate-0.8b-Q4_K_M.gguf"
export TMPDIR="$W/tmp"
cd "$W"
mkdir -p lanes
HOME="$W/lanes" node --preserve-symlinks-main bench/lanes.mjs "$@"
