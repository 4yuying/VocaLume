import {test} from 'node:test';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

test('Firefox keeps reader, OCR, caption scripts and notices without Chromium audio workers',()=>{
 const python=process.env.VOCALUME_TEST_PYTHON || process.env.VOCALUME_PYTHON || (process.platform==='win32'?'python':'python3');
 const pack=fileURLToPath(new URL('../../scripts/package-firefox-extension.py',import.meta.url));
 execFileSync(python,['-I','-B','-c',`
import json, runpy, sys
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

root = Path(sys.argv[1]).resolve().parents[1] / "extension"
manifest = json.loads((root / "manifest.json").read_bytes())
retain = set("""
background.js native-client.mjs reader-background.mjs reader/text-tools.js reader/messages.js
reader/content.js reader/content.css reader/ocr.html reader/ocr-engine.mjs reader/pdf.html
reader/vendor/ort/ort.wasm.min.mjs
reader/vendor/ort/ort-wasm-simd-threaded.wasm reader/vendor/ort/ort-wasm-simd-threaded.mjs
vendor/silero/LICENSE vendor/sherpa-onnx/LICENSE player-audio.js float-caption.js
LICENSE THIRD_PARTY_NOTICES.md PRIVACY.md
""".split())
omit = set("""
desktop/install.py desktop/install-windows.ps1 offscreen.html offscreen.js audio-worklet.js
desktop-worker.js speech-worker.js vad-worker.js whisper-runtime.js korean-zipformer-worker.js
korean-zipformer.mjs ort/ort-wasm-simd-threaded.asyncify.wasm ort/ort-wasm-simd-threaded.asyncify.mjs
vendor/silero/silero_vad_v5.onnx vendor/sherpa-onnx/sherpa-onnx-asr.js
vendor/sherpa-onnx/sherpa-onnx-wasm-web.js vendor/sherpa-onnx/sherpa-onnx-wasm-web.wasm
""".split())
for group in manifest["content_scripts"]:
    retain.update(group.get("js", []))
    retain.update(group.get("css", []))
for group in manifest["web_accessible_resources"]:
    retain.update(group["resources"])
assert not retain & omit
with TemporaryDirectory() as tmp:
    original, firefox = Path(tmp) / "base.zip", Path(tmp) / "firefox.zip"
    with ZipFile(original, "w") as src:
        src.writestr("manifest.json", json.dumps(manifest))
        src.writestr("INSTALL.md", "universal")
        for n in sorted(retain | omit):
            src.writestr(n, n)
    before = original.read_bytes()
    sys.argv = [sys.argv[1], str(original), str(firefox)]
    runpy.run_path(sys.argv[0], run_name="__main__")
    assert original.read_bytes() == before
    with ZipFile(firefox) as dst:
        assert set(dst.namelist()) == retain | {"manifest.json", "INSTALL.md"}
        assert all(dst.read(n) == n.encode() for n in retain)
        result = json.loads(dst.read("manifest.json"))
        assert result["background"]["scripts"] == ["background.js"]
        assert "service_worker" not in result["background"]
        assert set(result["permissions"]) == set(manifest["permissions"]) - {"tabCapture", "offscreen"}
        for key in ("content_scripts", "commands", "host_permissions", "optional_host_permissions"):
            assert result[key] == manifest[key]
        assert result["browser_specific_settings"]["gecko"]["id"] == "vocalume@4yuying.github.io"
        assert dst.read("INSTALL.md") == (root.parent / "docs/firefox-extension-install.md").read_bytes()
`,pack]);
});
