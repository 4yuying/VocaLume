"""Verify trusted, freshly built packages on their matching isolated CI runners."""
from pathlib import Path
from contextlib import contextmanager
import hashlib
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import unicodedata
import zipfile


def check(ok, msg):
    if not ok:
        raise ValueError(msg)


def one(parent, pattern):
    files = list(parent.glob(pattern))
    check(len(files) == 1 and files[0].is_file() and not files[0].is_symlink(), "Expected one " + pattern)
    file = files[0]
    print("FileBytes", file.name, file.stat().st_size, flush=True)
    return file


def digest(stream):
    h = hashlib.sha256()
    while part := stream.read(1024 * 1024):
        h.update(part)
    return h.hexdigest()


def snapshot(root):
    check(root.is_dir() and not root.is_symlink(), "Missing application directory")
    hashes = {}
    for entry in root.rglob("*"):
        key = unicodedata.normalize("NFC", entry.relative_to(root).as_posix())
        check(key not in hashes, "Ambiguous file " + key)
        if entry.is_symlink():
            target = os.readlink(entry)
            check(not os.path.isabs(target) and entry.resolve(strict=True).is_relative_to(root.resolve()), "External or broken link " + key)
            hashes[key] = "link:" + target
        elif entry.is_file():
            with entry.open("rb") as f:
                hashes[key] = digest(f)
        elif not entry.is_dir():
            raise ValueError("Unexpected file type " + key)
    return hashes


def compare(original, installed):
    missing = original.keys() - installed.keys()
    changed = [p for p, h in original.items() if p in installed and h != installed[p]]
    extra = installed.keys() - original.keys()
    check(not missing and not changed and not extra,
          f"Installer mismatch. Missing {sorted(missing)[:4]}, changed {changed[:4]}, additional {sorted(extra)[:4]}")
    check(any(key == "app.asar" or key.endswith("/app.asar") for key in original), "Empty application archive")
    print("VerifiedPayload", len(original), "files and links", flush=True)


@contextmanager
def mount(image, directory):
    directory.mkdir()
    subprocess.run(["hdiutil", "verify", str(image)], check=True, stdout=subprocess.DEVNULL)
    subprocess.run(["hdiutil", "attach", "-nobrowse", "-readonly", "-noautoopen",
                    "-mountpoint", str(directory), str(image)], check=True, stdout=subprocess.DEVNULL)
    try:
        yield directory / "VocaLume.app"
    finally:
        subprocess.run(["hdiutil", "detach", str(directory)], check=True)


def mac_zip(z):
    hashes = {}
    prefix = "VocaLume.app/"
    with zipfile.ZipFile(z) as archive:
        for item in archive.infolist():
            if item.is_dir() or item.filename.startswith("__MACOSX/"):
                continue
            check(item.filename.startswith(prefix), "Unexpected ZIP member")
            key = unicodedata.normalize("NFC", item.filename[len(prefix):])
            check(key not in hashes, "Duplicate member " + key)
            with archive.open(item) as stream:
                if (item.external_attr >> 16) & 0o170000 == 0o120000:
                    hashes[key] = "link:" + stream.read(4097).decode("utf8")
                else:
                    hashes[key] = digest(stream)
    return hashes


def linux_offset(image):
    # AppImage type 2 includes an ELF runtime followed by a SquashFS v4 filesystem.
    with image.open("rb") as f:
        data = f.read(4 * 1024 * 1024)
    check(data[:4] == b"\x7fELF" and data[8:11] == b"AI\x02", "Unexpected AppImage runtime")
    for match in re.finditer(b"hsqs", data):
        off = match.start()
        if off + 96 > len(data):
            continue
        block = struct.unpack_from("<I", data, off + 12)[0]
        version = struct.unpack_from("<HH", data, off + 28)
        used = struct.unpack_from("<Q", data, off + 40)[0]
        if version == (4, 0) and 4096 <= block <= 1048576 and not block & (block - 1) and 96 < used <= image.stat().st_size - off:
            return off
    raise ValueError("No valid SquashFS superblock in the AppImage runtime prefix")


def windows_files(dist, target):
    seven = shutil.which("7z")
    check(seven, "7-Zip required on the Windows runner")
    installer = one(dist, "*.exe")
    for src, folder in [(installer, "nsis"), (None, "payload")]:
        if src is None:
            src = one(target / "nsis", "**/app-64.7z")
        subprocess.run([seven, "x", "-y", "-o" + str(target / folder), str(src)],
                       check=True, stdout=subprocess.DEVNULL)
    return target / "payload"


def main():
    check(os.environ.get("GITHUB_ACTIONS") == "true" and os.environ.get("RUNNER_TEMP"), "Run in a clean CI environment")
    base = Path("dist").resolve()
    with tempfile.TemporaryDirectory(dir=os.environ["RUNNER_TEMP"]) as tmp:
        root = Path(tmp)
        if sys.platform == "darwin":
            original = snapshot(Path(os.environ["MAC_APP"]))
            with mount(one(base, "*.dmg"), root / "mounted") as app:
                compare(original, snapshot(app))
            compare(original, mac_zip(one(base, "*-mac.zip")))
        elif sys.platform == "win32":
            compare(snapshot(base / "win-unpacked"), snapshot(windows_files(base, root)))
        elif sys.platform == "linux":
            image = one(base, "*.AppImage")
            payload = root / "payload"
            subprocess.run(["unsquashfs", "-no-progress", "-processors", "2", "-offset",
                            str(linux_offset(image)), "-d", str(payload), str(image)], check=True)
            # AppRun and desktop integration are added at the image root.
            # Compare the entire embedded resources tree and the Electron executable.
            original = base / "linux-unpacked"
            compare(snapshot(original / "resources"), snapshot(payload / "resources"))
            binary = one(original, "live-translate")
            with binary.open("rb") as a, (payload / binary.name).open("rb") as b:
                check(digest(a) == digest(b), "Linux executable mismatch")
        else:
            raise ValueError("Unsupported CI platform")


if __name__ == "__main__":
    main()
