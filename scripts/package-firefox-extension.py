"""Package a Firefox build from the universal Chromium extension ZIP.

Firefox MV3 runs the background as an event page (background.scripts), needs a
gecko add-on ID, and has no tabCapture or offscreen APIs. Tab-audio captions
therefore stay Chromium-only; page, chat, comment, selection and typing
translation work in Firefox.
"""

import json
import sys
from pathlib import Path
from zipfile import ZipFile

GECKO_ID = "vocalume@4yuying.github.io"
# Firefox 140 provides native consent for data sent to translation providers.
MIN_FIREFOX = "140.0"
CHROMIUM_ONLY_PERMISSIONS = {"offscreen", "tabCapture"}
NATIVE_HOST_FILES = {
    "desktop/install-windows.ps1", "desktop/install-mac.cjs",
    "desktop/windows-host.cjs", "desktop/capture-lease.mjs",
}


def firefox_manifest(raw):
    manifest = json.loads(raw)
    background = manifest.get("background", {})
    worker = background.pop("service_worker", None)
    if worker:
        background["scripts"] = [worker]
    manifest["background"] = background
    manifest["permissions"] = [
        p for p in manifest.get("permissions", []) if p not in CHROMIUM_ONLY_PERMISSIONS
    ]
    manifest["browser_specific_settings"] = {
        "gecko": {
            "id": GECKO_ID,
            "strict_min_version": MIN_FIREFOX,
            "data_collection_permissions": {
                "required": ["websiteContent", "personalCommunications", "authenticationInfo"]
            },
        }
    }
    return json.dumps(manifest, ensure_ascii=False, indent=2).encode("utf-8")


def main():
    source, target = map(Path, sys.argv[1:])
    if source.resolve() == target.resolve():
        raise ValueError("Firefox and universal ZIP paths must differ")

    root = Path(__file__).resolve().parents[1]
    guide = root / "docs" / "firefox-extension-install.md"
    with ZipFile(source) as universal, ZipFile(target, "w") as firefox:
        universal.getinfo("manifest.json")
        for entry in universal.infolist():
            name = entry.filename
            if (name.startswith("desktop/") and name not in NATIVE_HOST_FILES) or name in {"offscreen.html", "offscreen.js"}:
                continue
            data = universal.read(entry)
            if name == "manifest.json":
                data = firefox_manifest(data)
            elif name in NATIVE_HOST_FILES:
                data = (root / "extension" / name).read_bytes()
            elif name == "INSTALL.md":
                data = guide.read_bytes()
            firefox.writestr(entry, data, compresslevel=9)


if __name__ == "__main__":
    main()
