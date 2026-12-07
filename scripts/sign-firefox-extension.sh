#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 2 || ! -f "$1" ]]; then
  echo "Usage: $0 <Firefox candidate ZIP> <output directory>" >&2
  exit 2
fi

if [[ -z "${WEB_EXT_API_KEY:-}" || -z "${WEB_EXT_API_SECRET:-}" ]]; then
  echo "Mozilla AMO signing requires WEB_EXT_API_KEY and WEB_EXT_API_SECRET." >&2
  exit 2
fi

source_dir="$(mktemp -d)"
trap 'rm -rf -- "$source_dir"' EXIT
unzip -q "$1" -d "$source_dir"
test -f "$source_dir/manifest.json"
mkdir -p "$2"

npx --yes --package web-ext@10.9.0 web-ext lint --source-dir "$source_dir"
npx --yes --package web-ext@10.9.0 web-ext sign --channel=unlisted \
  --source-dir "$source_dir" --artifacts-dir "$2"
