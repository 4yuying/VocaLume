#!/usr/bin/env bash
set -euo pipefail

app_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
bundle="${VOCALUME_LLAMA_BUNDLE:-$app_root/../desktop-app/node_modules/node-llama-cpp/llama/gitRelease.bundle}"
revision=eaced9a156dcfc8133231a0a292cda094b9fdc78
build_root="${VOCALUME_PLAMO_BUILD_DIR:-$app_root/.build/plamo}"
mode="${1:-ios}"
cmake_bin="${CMAKE:-cmake}"

case "$mode" in
    ios)
        for sdk in iphoneos iphonesimulator; do
            if ! xcrun --sdk "$sdk" --show-sdk-path >/dev/null 2>&1; then
                echo "The $sdk SDK is missing. Install and select full Xcode before building for iPhone." >&2
                exit 1
            fi
        done
        ;;
    macos) ;;
    *) echo "Usage: $0 [ios|macos]" >&2; exit 2 ;;
esac

if ! command -v "$cmake_bin" >/dev/null; then
    echo "CMake 3.24 or later is required." >&2
    exit 1
fi
if [[ ! -f "$bundle" ]]; then
    echo "Set VOCALUME_LLAMA_BUNDLE to llama/gitRelease.bundle from node-llama-cpp 3.22.3." >&2
    exit 1
fi
if [[ "$(git bundle list-heads "$bundle" HEAD)" != "$revision HEAD" ]]; then
    echo "The llama.cpp bundle does not match the pinned PLaMo runtime revision." >&2
    exit 1
fi

mkdir -p "$build_root"
source_dir="$build_root/llama-src"
if [[ ! -d "$source_dir/.git" ]]; then
    git -c advice.detachedHead=false clone --quiet "$bundle" "$source_dir"
fi
if [[ "$(git -C "$source_dir" rev-parse HEAD)" != "$revision" ]]; then
    echo "The cached llama.cpp checkout does not match the pinned revision." >&2
    exit 1
fi

build_framework() {
    local destination="$1"
    shift
    "$cmake_bin" -S "$app_root/Native/Plamo" -B "$destination" \
        -DLLAMA_SOURCE_DIR="$source_dir" -DCMAKE_BUILD_TYPE=Release "$@" >&2
    "$cmake_bin" --build "$destination" --config Release --target PlamoNative \
        --parallel "${VOCALUME_NATIVE_BUILD_JOBS:-4}" >&2
    local output
    output="$(find "$destination" -type d -name PlamoNative.framework -print -quit)"
    if [[ -z "$output" ]]; then
        echo "PlamoNative.framework was not generated." >&2
        return 1
    fi
    if [[ -d "$output/Versions/Current/Modules" && ! -e "$output/Modules" ]]; then
        ln -s Versions/Current/Modules "$output/Modules"
    fi
    mkdir -p "$output/Modules"
    if [[ ! -f "$output/Modules/module.modulemap" ]]; then
        cp "$app_root/Native/Plamo/module.modulemap" "$output/Modules/"
    fi
    local resources="$output"
    if [[ -d "$output/Resources" ]]; then
        resources="$output/Resources"
    fi
    cp "$source_dir/LICENSE" "$resources/LICENSE-llama.cpp"
    printf '%s\n' "$output"
}

if [[ "$mode" == macos ]]; then
    build_framework "$build_root/macos" -DCMAKE_OSX_DEPLOYMENT_TARGET=14.0 -DCMAKE_OSX_ARCHITECTURES="$(uname -m)"
    exit 0
fi

ios_flags=(-G Xcode -DCMAKE_SYSTEM_NAME=iOS -DCMAKE_OSX_DEPLOYMENT_TARGET=18.0
    -DCMAKE_XCODE_ATTRIBUTE_CODE_SIGNING_ALLOWED=NO)
phone="$(build_framework "$build_root/iphoneos" "${ios_flags[@]}" \
    -DCMAKE_OSX_SYSROOT=iphoneos -DCMAKE_OSX_ARCHITECTURES=arm64)"
simulator="$(build_framework "$build_root/iphonesimulator" "${ios_flags[@]}" \
    -DCMAKE_OSX_SYSROOT=iphonesimulator -DCMAKE_OSX_ARCHITECTURES="$(uname -m)")"

output_dir="$app_root/Frameworks"
mkdir -p "$output_dir"
stage="$(mktemp -d "$build_root/xcframework.XXXXXX")"
trap 'rm -rf "$stage"' EXIT
xcrun xcodebuild -create-xcframework -framework "$phone" -framework "$simulator" \
    -output "$stage/PlamoNative.xcframework" >&2
rm -rf "$output_dir/PlamoNative.xcframework"
mv "$stage/PlamoNative.xcframework" "$output_dir/"
printf '%s\n' "$output_dir/PlamoNative.xcframework"
