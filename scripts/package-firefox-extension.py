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
# Native-host setup scripts are written for Chrome/Opera manifests.
SKIP_PREFIXES = ("desktop/",)
# Only offscreen.js starts these workers. Keep player-audio.js, the separate
# reader/vendor/ort OCR runtime, native messaging and all license notices.
CHROMIUM_AUDIO_FILES = {
    "offscreen.html", "offscreen.js", "audio-worklet.js", "desktop-worker.js",
    "speech-worker.js", "vad-worker.js", "whisper-runtime.js",
    "korean-zipformer-worker.js", "korean-zipformer.mjs",
    "ort/ort-wasm-simd-threaded.asyncify.mjs", "ort/ort-wasm-simd-threaded.asyncify.wasm",
    "vendor/silero/silero_vad_v5.onnx", "vendor/sherpa-onnx/sherpa-onnx-asr.js",
    "vendor/sherpa-onnx/sherpa-onnx-wasm-web.js", "vendor/sherpa-onnx/sherpa-onnx-wasm-web.wasm",
}
READER_FILES = ("reader-background.mjs", "reader/text-tools.js", "reader/messages.js", "reader/content.js", "reader/content.css")
READER_COMMANDS = {"reader-page", "reader-selection"}


def verify_reader(universal):
    manifest = json.loads(universal.read("manifest.json"))
    missing_files = sorted(set(READER_FILES) - set(universal.namelist()))
    missing_commands = sorted(READER_COMMANDS - set(manifest.get("commands", {})))
    if missing_files or missing_commands:
        raise ValueError(f"Firefox reader is incomplete: files={missing_files}, commands={missing_commands}")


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

    guide = Path(__file__).resolve().parents[1] / "docs" / "firefox-extension-install.md"
    with ZipFile(source) as universal:
        verify_reader(universal)

    with ZipFile(source) as universal, ZipFile(target, "w") as firefox:
        for entry in universal.infolist():
            name = entry.filename
            if name.startswith(SKIP_PREFIXES) or name in CHROMIUM_AUDIO_FILES:
                continue
            data = universal.read(entry)
            if name == "manifest.json":
                data = firefox_manifest(data)
            elif name == "INSTALL.md":
                data = guide.read_bytes()
            firefox.writestr(entry, data, compresslevel=9)


if __name__ == "__main__":
    main()
