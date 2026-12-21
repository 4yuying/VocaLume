#!/bin/bash
set -eu
export D="$(cd "$(dirname "$0")/.." && pwd)" W="${W:-/Volumes/VLWeb471}"
export TMPDIR="$W/tmp"
cd "$W"
node --preserve-symlinks-main bench/power.mjs
