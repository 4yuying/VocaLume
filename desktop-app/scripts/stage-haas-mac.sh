#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
dest=resources/haas-ja-arm64
# Never stage through a symlink in a reused checkout.
for target in resources "$dest" "$dest"/{speech,libspeech.4.dylib,Haas-ja-LICENSE.txt,speech.cpp-LICENSE.txt}; do
  if [[ -L "$target" ]]; then echo "Refusing linked staging path: $target" >&2; exit 1; fi
done
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
runtime=https://github.com/nyosegawa/speech.cpp/releases/download/v0.10.1/speech-0.10.1-macos-arm64-metal.zip
model=https://huggingface.co/sakasegawa/Haas-ja-v1.0-GGUF/resolve/6b965d5007ba780585de51549d57a8c1c0d67c7e
curl --proto '=https' -fLsS --retry 3 "$runtime" -o "$stage/runtime.zip"
(
  cd "$stage"
  shasum -a 256 -c <<'SUMS'
ff24f6f58c9d2dedb01caa88ba043ae845c76eff228e4cbfae5de749174404c1  runtime.zip
SUMS
  unzip -q runtime.zip speech libspeech.4.dylib
)
curl --proto '=https' -fLsS --retry 3 "$model/LICENSE" -o "$stage/Haas-ja-LICENSE.txt"
curl --proto '=https' -fLsS --retry 3 https://raw.githubusercontent.com/nyosegawa/speech.cpp/v0.10.1/LICENSE -o "$stage/speech.cpp-LICENSE.txt"
for notice in "$stage/"{Haas-ja-LICENSE.txt,speech.cpp-LICENSE.txt}; do test -s "$notice"; done
mkdir -p "$dest"
install -m 755 "$stage/speech" "$stage/libspeech.4.dylib" "$dest/"
install -m 644 "$stage/"{Haas-ja-LICENSE.txt,speech.cpp-LICENSE.txt} "$dest/"
