#!/usr/bin/env bash
set -euo pipefail

# Run after activating Emscripten 7.0.0. This produces a local test runtime.
output_directory="${1:?Pass the haas-runtime output directory}"
work_directory="$(mktemp -d)"
trap 'rm -rf "$work_directory"' EXIT

git clone --quiet --depth 1 --branch v0.11.2 --recurse-submodules --shallow-submodules \
  https://github.com/nyosegawa/speech.cpp.git "$work_directory/source"
emcmake cmake -S "$work_directory/source" -B "$work_directory/build" \
  -DCMAKE_BUILD_TYPE=Release -DSPEECH_WASM_FAMILIES=fastconformer
cmake --build "$work_directory/build" --parallel 4

mkdir -p "$output_directory"
cp "$work_directory/build"/libspeech.{js,wasm} "$output_directory/"
cp "$work_directory/source/LICENSE" "$output_directory/LICENSE.speech.cpp"
python3 - "$work_directory/build/speech.mjs" "$output_directory/speech-asr.mjs" <<'PY'
from pathlib import Path
import sys

source, destination = map(Path, sys.argv[1:])
wrapper = source.read_text(encoding='utf-8')
insert_at = wrapper.index('  /** Frees the model;')
wrapper = wrapper[:insert_at] + '''  transcribe(samples, sampleRate) {
    const m = this.#m;
    return this.#request(samples, sampleRate, {}, (request) => m._speech_transcribe(request),
                         (result) => m.UTF8ToString(m._speech_result_text(result)));
  }

''' + wrapper[insert_at:]
destination.write_text(wrapper, encoding='utf-8')
PY
