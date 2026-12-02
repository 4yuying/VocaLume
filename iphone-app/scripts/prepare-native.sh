#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
for sdk in iphoneos iphonesimulator; do
    if ! xcrun --sdk "$sdk" --show-sdk-path >/dev/null 2>&1; then
        echo "Full Xcode with iOS platform support is required (missing $sdk SDK)." >&2
        exit 1
    fi
done
export CMAKE_BIN="${CMAKE_BIN:-${CMAKE:-cmake}}"
export CMAKE="${CMAKE:-$CMAKE_BIN}"
"$script_dir/build-haas.sh" iphoneos iphonesimulator
"$script_dir/build-plamo.sh" ios
