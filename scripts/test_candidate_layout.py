"""Offline checks for candidate headers and extension package layouts."""
import importlib.util
import io
from pathlib import Path
import stat
import unittest
from zipfile import ZipInfo


spec = importlib.util.spec_from_file_location("candidate", Path(__file__).with_name("check-candidate.py"))
candidate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(candidate)


def member(name, kind=stat.S_IFREG, size=1):
    entry = ZipInfo(name)
    entry.external_attr = kind << 16
    entry.file_size = size
    return entry


class LayoutTests(unittest.TestCase):
    def test_installers(self):
        stub = b"MZ" + bytes(58) + (128).to_bytes(4, "little") + bytes(64)
        candidate.check_windows_header(io.BytesIO(stub + b"PE\0\0"))
        with self.assertRaisesRegex(ValueError, "PE signature"):
            candidate.check_windows_header(io.BytesIO(stub))
        elf = b"\x7fELF\x02\x01\x01\0AI\x02" + bytes(7) + b">\0"
        candidate.check_appimage_header(elf)
        for ident in (b"\x01\x01", b"\x02\x02"):
            with self.assertRaisesRegex(ValueError, "x64 AppImage"):
                candidate.check_appimage_header(elf[:4] + ident + elf[6:])

    def test_browser_layouts(self):
        source = {"background": {"service_worker": "background.js", "type": "module"},
                  "web_accessible_resources": [{"resources": ["reader/ocr.html"]}]}
        common = [member("reader/", stat.S_IFDIR, 0)] + [member(name) for name in (
            "background.js", "popup.js", "native-client.mjs", "reader/ocr.html",
            "reader/ocr-frame.mjs", "reader/ocr-engine.mjs")]
        windows = common + [member("desktop/windows-host.cjs"), member("desktop/install-windows.ps1")]
        universal = windows + [member("desktop/capture-lease.mjs"), member("desktop/install-mac.cjs")]
        check = candidate.check_browser_layout
        for suffix, files in (("", universal), ("-windows", windows), ("-firefox", common)):
            with self.subTest(suffix=suffix):
                actual = dict(source)
                if suffix == "-firefox":
                    actual["background"] = {"scripts": ["background.js"], "type": "module"}
                check(suffix, source, actual, files)
                for extra in ("background.js", "Reader/OCR.html", "reader\\ocr.html"):
                    with self.assertRaisesRegex(ValueError, "ZIP path"):
                        check(suffix, source, actual, files + [member(extra)])
                with self.assertRaisesRegex(ValueError, "file type"):
                    check(suffix, source, actual, files + [member("extra.js", stat.S_IFLNK)])
                with self.assertRaisesRegex(ValueError, "ocr-frame"):
                    check(suffix, source, actual, [e for e in files if e.filename != "reader/ocr-frame.mjs"])
                del actual["web_accessible_resources"]
                with self.assertRaisesRegex(ValueError, "web_accessible_resources"):
                    check(suffix, source, actual, [e for e in files if e.filename != "reader/ocr.html"])
        with self.assertRaisesRegex(ValueError, "Mac setup"):
            check("-windows", source, source, universal)
        with self.assertRaisesRegex(ValueError, "windows-host"):
            check("-windows", source, source, common + [member("desktop/install-windows.ps1"),
                                                       member("desktop/windows-host.cjs", size=0)])
