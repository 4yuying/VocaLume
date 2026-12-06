#!/bin/bash
# SPDX-License-Identifier: GPL-2.0-or-later
set -euo pipefail

if [[ $# != 4 ]]; then
  echo "Usage: $0 /path/to/OBS.app /path/to/obs-studio-33.0.3 /path/to/simde-0.8.2 /path/to/output-directory" >&2
  exit 2
fi

obs_app="$1"
obs_src="$2"
simde_src="$3"
output="$4"
script_dir="$(cd "$(dirname "$0")" && pwd)"
libobs="$obs_app/Contents/Frameworks/libobs.framework/libobs"
version="$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$obs_app/Contents/Info.plist")"
[[ "$version" == 33.0.3 ]] || { echo "OBS 33.0.3 is required." >&2; exit 1; }
/usr/bin/lipo -verify_arch arm64 "$libobs"

name=vocalume-browser-bootstrap
bundle="$output/$name.plugin"
mkdir -p "$output"
mkdir "$bundle"
mkdir -p "$bundle/Contents/MacOS"
config="$(mktemp -d)"
trap 'rm -r "$config"' EXIT
sed -e '/^#cmakedefine/d' -e 's/@OBS_RELEASE_CANDIDATE@/0/' -e 's/@OBS_BETA@/0/' \
  "$obs_src/libobs/obsconfig.h.in" > "$config/obsconfig.h"
xcrun clang -arch arm64 -mmacosx-version-min=13.0 -O2 -Wall -Wextra -Werror \
  -bundle -I"$config" -I"$obs_src/libobs" -isystem "$simde_src" "$script_dir/bootstrap.c" "$libobs" \
  -o "$bundle/Contents/MacOS/$name"

cat > "$bundle/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "https://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key><string>vocalume-browser-bootstrap</string>
  <key>CFBundleIdentifier</key><string>org.vocalume.obs-browser-bootstrap</string>
  <key>CFBundleName</key><string>VocaLume OBS Browser Bootstrap</string>
  <key>CFBundlePackageType</key><string>BNDL</string>
  <key>CFBundleShortVersionString</key><string>1.0.0</string>
  <key>CFBundleVersion</key><string>1</string>
</dict>
</plist>
PLIST
codesign --sign - "$bundle"
codesign --verify --strict "$bundle"
printf '%s\n' "$bundle"
