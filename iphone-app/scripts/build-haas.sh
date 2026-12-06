#!/usr/bin/env bash
set -euo pipefail

app_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
build_dir="${HAAS_BUILD_DIR:-$app_dir/.build/haas}"
revision=cc16a71e46ee3324ca07f9df4d90ce43622ae598
source_dir="${SPEECH_CPP_SOURCE:-$build_dir/speech.cpp}"
cmake_bin="${CMAKE_BIN:-cmake}"
platforms=("${@:-iphoneos}")

command -v "$cmake_bin" >/dev/null || { echo "Install CMake or set CMAKE_BIN." >&2; exit 1; }

for platform in "${platforms[@]}"; do
    case "$platform" in
        macosx|iphoneos|iphonesimulator) ;;
        *) echo "Unsupported SDK: $platform" >&2; exit 1 ;;
    esac
    xcrun --sdk "$platform" --show-sdk-path >/dev/null
done

mkdir -p "$build_dir"
if [[ ! -e "$source_dir/.git" ]]; then
    git clone --filter=blob:none https://github.com/nyosegawa/speech.cpp.git "$source_dir"
    git -C "$source_dir" checkout --detach "$revision"
    git -C "$source_dir" submodule update --init --recursive
fi
if [[ "$(git -C "$source_dir" rev-parse HEAD)" != "$revision" ]] ||
   [[ "$(git -C "$source_dir/ggml" rev-parse HEAD)" != "$(git -C "$source_dir" rev-parse HEAD:ggml)" ]]; then
    echo "SPEECH_CPP_SOURCE must be at $revision with its ggml submodule initialized." >&2
    exit 1
fi
build_dir="$(cd "$build_dir" && pwd)"
source_dir="$(cd "$source_dir" && pwd)"

framework_args=()
for platform in "${platforms[@]}"; do
    sdk_path="$(xcrun --sdk "$platform" --show-sdk-path)"
    system_name=iOS
    deployment_target=18.0
    if [[ "$platform" == macosx ]]; then
        system_name=Darwin
        deployment_target=15.0
    fi

    output="$build_dir/$platform"
    "$cmake_bin" -S "$app_dir/Native/Haas" -B "$output" \
        -DCMAKE_BUILD_TYPE=Release \
        -DCMAKE_SYSTEM_NAME="$system_name" \
        -DCMAKE_OSX_SYSROOT="$sdk_path" \
        -DCMAKE_OSX_ARCHITECTURES=arm64 \
        -DCMAKE_OSX_DEPLOYMENT_TARGET="$deployment_target" \
        -DSPEECH_CPP_SOURCE="$source_dir" \
        -DBUILD_SHARED_LIBS=OFF \
        -DGGML_METAL=OFF \
        -DGGML_BLAS=OFF \
        -DGGML_OPENMP=OFF \
        -DGGML_NATIVE=OFF \
        -DGGML_CPU_REPACK=OFF
    "$cmake_bin" --build "$output" --target speech --parallel 4

    framework="$output/speech/HaasNative.framework"
    contents="$framework"
    if [[ -d "$framework/Versions/A" ]]; then
        contents="$framework/Versions/A"
        ln -sfn Versions/Current/Headers "$framework/Headers"
        ln -sfn Versions/Current/Modules "$framework/Modules"
    fi
    mkdir -p "$contents/Headers" "$contents/Modules"
    cp "$source_dir/include/speech.h" "$contents/Headers/"
    cat > "$contents/Modules/module.modulemap" <<'MODULE'
framework module HaasNative {
    umbrella header "speech.h"
    export *
}
MODULE
    framework_args+=(-framework "$framework")
done

# A macOS-only build can validate the same C/Swift integration without Xcode.
if [[ "${#platforms[@]}" -eq 1 && "${platforms[0]}" == macosx ]]; then
    printf '%s\n' "${framework_args[1]}"
    exit 0
fi
mkdir -p "$app_dir/Frameworks"
output="$build_dir/HaasNative.xcframework"
if [[ -e "$output" ]]; then
    rm -rf "$output"
fi
xcodebuild -create-xcframework "${framework_args[@]}" -output "$output"
destination="$app_dir/Frameworks/HaasNative.xcframework"
if [[ -e "$destination" ]]; then
    rm -rf "$destination"
fi
ditto "$output" "$destination"
printf '%s\n' "$destination"
