#!/usr/bin/env bash
set -euo pipefail
resource="$1/Contents/Resources/haas-ja"
test -d "$resource" && test ! -L "$resource" || exit 1
for name in speech libspeech.4.dylib Haas-ja-LICENSE.txt speech.cpp-LICENSE.txt; do
  test ! -L "$resource/$name"
  test -f "$resource/$name"
  test -s "$resource/$name"
done
test -x "$resource/speech"
test "$(lipo -archs "$resource/speech")" = arm64
# Keep the offline runtime and attribution in the bundle, never model weights.
shopt -s dotglob nullglob
weights=("$resource"/*.[gG][gG][uU][fF])
test "${#weights[@]}" -eq 0
test "$(lipo -archs "$resource/libspeech.4.dylib")" = arm64
# The pinned Metal CLI can link speech.cpp statically. Require the actual
# model and ASR entry points for that build. A foreign libspeech path must
# still fail even if the executable also exports the C API.
linked=$(LC_ALL=C otool -L "$resource/speech" | awk '
  NR > 1 && / \(compatibility version / {
    # Install names can contain whitespace. Inspect the whole name, not $1.
    sub(/^[[:space:]]+/, "")
    sub(/ \(compatibility version .*/, "")
    # Darwin awk treats '/' inside a negated character class as the end of the regexp.
    name=$0
    sub(/^.*\//, "", name)
    if (name ~ /libspeech.*\.dylib$/) {
      if ($0 !~ /^@(rpath|loader_path|executable_path)\/libspeech\.4\.dylib$/) exit 1
      print $0
    }
  }
')
if [[ -z "$linked" ]]; then
  nm -gU "$resource/speech" | awk '
    $NF == "_speech_api_version_major" { api=1 }
    $NF == "_speech_model_load" { model=1 }
    $NF == "_speech_transcribe" { asr=1 }
    END { exit !(api && model && asr) }
  '
fi
