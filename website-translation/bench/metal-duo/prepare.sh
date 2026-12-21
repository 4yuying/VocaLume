#!/bin/bash
set -eu
dir="$B/直播進階版"
if ! test -d headers;then
 git clone -q --no-checkout "$W/node_modules/node-llama-cpp/llama/gitRelease.bundle" headers
 git -C headers archive HEAD include/ ggml/include/ | tar -x -C headers
fi
test "$(git -C headers rev-parse HEAD)" = eaced9a156dcfc8133231a0a292cda094b9fdc78
cp -n "$dir/source/desktop-app/scripts/plamo-metal.mm" base.mm || true
cmp "$dir/source/desktop-app/scripts/plamo-metal.mm" base.mm
lib="$dir/release/mac-arm64/VocaLume.app/Contents/Resources/app.asar.unpacked/node_modules/@node-llama-cpp/mac-arm64-metal/bins/mac-arm64-metal"
if ! test -d lib;then cp -R "$lib" lib;fi
for f in lib/*;do cmp "$f" "$lib/$(basename "$f")"; done
xcrun clang++ -std=c++17 -O3 -fobjc-arc -target arm64-apple-macos14.0 -Iheaders/include -Iheaders/ggml/include -framework Foundation -framework Accelerate -Llib -lllama.metal.v0.9.0 -lggml-base -lggml.metal.v0.9.0 -Wl,-rpath,@executable_path/lib probe.mm -o duo-probe
shasum -a 256 base.mm probe.mm duo-probe lib/libllama.metal.v0.9.0.dylib
node inputs.mjs
