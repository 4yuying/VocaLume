#!/bin/bash
# Deliberately omit the optional helper in an independent clone. No user
# profile, installed host, model download or registration is required.
set -eu
export D="$(cd "$(dirname "$0")/.." && pwd)" W="${W:-/Volumes/VLWeb471}"
export TMPDIR="$W/tmp" VL_NATIVE=1 VL_FUNCTIONAL=1
if [[ "${FALLBACK_BUILD:-duplex3}" == candidate ]];then unset VL_PAGE_PAIR;else export VL_PAGE_PAIR=1;fi
build="${FALLBACK_BUILD:-duplex3}"
missing="nohelper"
if [[ "$build" == candidate ]];then missing="nohelper-selected";fi
root="$W/web-candidate9"
export VL_EXTENSION="$root/$build/extension"
cd "$D"
for scenario in "$@";do
  case "$scenario" in
   legacy) export VL_APP_BIN="$D/../VocaLume-4.7.1/release/mac-arm64/VocaLume.app/Contents/MacOS/VocaLume";;
   caption) export VL_APP_BIN="$D/../VocaLume-4.7.1/4.7.1 字幕修訂版/VocaLume.app/Contents/MacOS/VocaLume";;
   missing)
    if test ! -e "$root/$missing"; then
      mkdir "$root/$missing"
      cp -cR "$root/runtime/VocaLume.app" "$root/$missing"
      for item in Info.plist Resources/app.asar;do
       cp "$root/$build/VocaLume.app/Contents/$item" "$root/$missing/VocaLume.app/Contents/$item"
      done
    fi
    export VL_APP_BIN="$root/$missing/VocaLume.app/Contents/MacOS/VocaLume"
    test ! -e "$root/$missing/VocaLume.app/Contents/Resources/bridge-scripts/bin/plamo-page";;
   *) exit 2;;
  esac
  name="${RUN_PREFIX:-bridge3}-$scenario"
  test ! -e "validation/$name.json"
  test -x "$VL_APP_BIN"
  bash bench/run.sh "$name" vl fallback >"validation/$name.log" 2>&1 || { tail -10 "validation/$name.log";exit 1; }
  python3 - "$name" <<'PY'
from pathlib import Path
import json,sys
j=json.load(open('validation/'+sys.argv[1]+'.json'))
assert not j.get('error') and not j['errors']
assert 'org.jtl.companion' in j['native']['started'] and set(j['network'])=={'https://example.invalid/fixture'}
assert not any('paired-capable' in m for t,m in j['phases'])
assert [p['metrics']['coverage']for p in j['pages']]==[2,9] and not any(p['diff']for p in j['pages'])
print(sys.argv[1],j['pages'][0]['rows'][0]['value'],j['pages'][1]['rows'][3]['value'])
PY
done
