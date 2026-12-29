"""Small local fixtures. No installer tools or native binaries are invoked."""
from contextlib import nullcontext, redirect_stdout
import hashlib
import importlib.util
import io
import os
from pathlib import Path
import stat
import tempfile
import unittest
from unittest.mock import patch
import zipfile


spec = importlib.util.spec_from_file_location("payload", Path(__file__).with_name("verify-installer-payload.py"))
payload = importlib.util.module_from_spec(spec)
spec.loader.exec_module(payload)


class InstallerPayloadTests(unittest.TestCase):
    @unittest.skipIf(os.name == "nt", "Unix file permissions")
    def test_linux_runtime_and_count(self):
        with tempfile.TemporaryDirectory() as tmp:
            source, image = Path(tmp) / "original", Path(tmp) / "image"
            for tree in (source, image):
                (tree / "resources").mkdir(parents=True)
                (tree / "resources/app.asar").write_bytes(b"asar")
                (tree / "live-translate").write_bytes(b"app")
                (tree / "live-translate").chmod(0o755)
                (tree / "libffmpeg.so").write_bytes(b"ffi")
                (tree / "resources/alias").symlink_to("app.asar")
            (image / "AppRun").write_bytes(b"launcher")
            self.assertEqual(payload.compare_linux(source, image), 4)
            (image / "live-translate").chmod(0o644)
            with self.assertRaisesRegex(ValueError, "live-translate"):
                payload.compare_linux(source, image)
            (image / "live-translate").chmod(0o755)
            (image / "libffmpeg.so").write_bytes(b"bad")
            with self.assertRaisesRegex(ValueError, "libffmpeg"):
                payload.compare_linux(source, image)

    def test_required_archive_is_not_an_empty_file_or_link(self):
        for record in [(hashlib.sha256(b"").hexdigest(), False), ("link", "elsewhere")]:
            files = {"resources/app.asar": record}
            with self.assertRaisesRegex(ValueError, "application archive"):
                payload.compare(files, files)

    def test_mac_zip_lost_execute_bit_never_reports_dmg_success(self):
        archive, binary = "Contents/Resources/app.asar", "Contents/MacOS/VocaLume"
        record = hashlib.sha256(b"data").hexdigest()
        original = {archive: (record, False), binary: (record, True)}
        data = io.BytesIO()
        with zipfile.ZipFile(data, "w") as z:
            for name in original:
                item = zipfile.ZipInfo("VocaLume.app/" + name)
                item.external_attr = (stat.S_IFREG | 0o644) << 16
                z.writestr(item, b"data")
        output = io.StringIO()
        env = {"GITHUB_ACTIONS": "true", "RUNNER_TEMP": "unused", "MAC_APP": "VocaLume.app"}
        with patch.dict(os.environ, env), patch.object(payload.sys, "platform", "darwin"), \
                patch.object(tempfile, "TemporaryDirectory", return_value=nullcontext("tmp")), \
                patch.object(payload, "one", side_effect=["image.dmg", data]), \
                patch.object(payload, "mount", return_value=nullcontext("mounted")), \
                patch.object(payload, "snapshot", return_value=original), redirect_stdout(output):
            with self.assertRaisesRegex(ValueError, binary):
                payload.main()
        self.assertNotIn("VerifiedPayload", output.getvalue())


if __name__ == "__main__":
    unittest.main()
