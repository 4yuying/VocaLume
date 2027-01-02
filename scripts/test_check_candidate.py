"""Validate all three browser archive layouts with tiny in-memory ZIPs."""
import importlib.util
import io
import json
from pathlib import Path
import unittest
from unittest.mock import patch
from zipfile import ZipFile


spec = importlib.util.spec_from_file_location("candidate", Path(__file__).with_name("check-candidate.py"))
candidate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(candidate)


class BrowserArchiveTests(unittest.TestCase):
    def check(self, suffix, missing=None, empty=None, drift=None):
        manifest = {
            "version": "1.0.0",
            "background": {"scripts": ["background.js"]} if suffix == "-firefox" else {"service_worker": "background.js"},
            "action": {"default_popup": "popup.html", "default_icon": {"16": "action.png"}},
            "icons": {"32": "icon.png"},
            "content_scripts": [{"js": ["content.js"], "css": ["content.css"]}],
            "web_accessible_resources": [{"resources": ["reader/ocr.html"]}],
        }
        data = io.BytesIO()
        with ZipFile(data, "w") as archive:
            archive.writestr("manifest.json", json.dumps(manifest))
            for name in ("background.js", "popup.html", "icon.png", "action.png", "reader/ocr.html",
                         "popup.css", "player-audio.js", "float-caption.js", "reader/content.js", "content.js", "content.css"):
                if name != missing:
                    archive.writestr(name, b"" if name == empty else b"fixture")
        def source_bytes(path):
            if path.name == "manifest.json":
                return json.dumps(manifest).encode()
            return b"out of date" if path.relative_to("extension").as_posix() == drift else b"fixture"

        with patch.dict(vars(candidate), one=lambda _: data, root=Path("."), version=manifest["version"]), \
                patch.object(Path, "read_bytes", source_bytes):
            candidate.check_browser(suffix)

    def test_manifest_assets(self):
        for suffix in ("", "-windows", "-firefox"):
            with self.subTest(suffix=suffix):
                self.check(suffix)
                for name in ("background.js", "popup.html", "icon.png", "action.png", "reader/ocr.html", "content.css"):
                    with self.assertRaisesRegex(ValueError, f"Missing {name}"):
                        self.check(suffix, missing=name)
                with self.assertRaisesRegex(ValueError, "Empty background.js"):
                    self.check(suffix, empty="background.js")
                with self.assertRaisesRegex(ValueError, "Outdated reader/content.js"):
                    self.check(suffix, drift="reader/content.js")
