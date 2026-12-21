#!/bin/bash
set -eu
export LAB="$PWD/lab-$1"
export BUILD="$PWD/desktop-app"
mkdir "$LAB"
ln -s "$PWD/runtime" "$LAB/previous"
node pack-local.cjs > "$LAB/pack.log"
app="$PWD/$1/VocaLume.app"
cp "$LAB/local-pack/Contents/Resources/app.asar" "$app/Contents/Resources/app.asar"
python3 - "$app/Contents/Info.plist" "$LAB/local-pack/archive-hash.txt" <<'PY'
from pathlib import Path
import sys,plistlib
info=Path(sys.argv[1])
cfg=plistlib.loads(info.read_bytes())
cfg['ElectronAsarIntegrity']['Resources/app.asar']['hash']=Path(sys.argv[2]).read_text().strip()
info.write_bytes(plistlib.dumps(cfg,sort_keys=False))
PY
cat "$LAB/pack.log"; shasum -a 256 "$app/Contents/Resources/app.asar"
