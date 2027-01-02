"""Verify trusted, freshly built packages on their matching isolated CI runners."""
from pathlib import Path
from contextlib import contextmanager
import hashlib
import os
import re
import shutil
import stat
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


def snapshot(root, top_level=None):
    check(root.is_dir() and not root.is_symlink(), "Missing application directory")
    hashes = {}
    # Unlike rglob, iterdir propagates directory read errors.
    pending = [p for p in root.iterdir() if top_level is None or p.name in top_level]
    while pending:
        entry = pending.pop()
        key = unicodedata.normalize("NFC", entry.relative_to(root).as_posix())
        check(key not in hashes, "Ambiguous file " + key)
        mode = entry.lstat().st_mode
        if stat.S_ISLNK(mode):
            target = os.readlink(entry)
            check(not os.path.isabs(target) and entry.resolve(strict=True).is_relative_to(root.resolve()), "External or broken link " + key)
            hashes[key] = ("link", target)
        elif stat.S_ISREG(mode):
            with entry.open("rb") as f:
                hashes[key] = (digest(f), bool(mode & stat.S_IXUSR))
        elif stat.S_ISDIR(mode):
            pending.extend(entry.iterdir())
        else:
            raise ValueError("Unexpected file type " + key)
    return hashes


def compare(original, installed, archive="resources/app.asar"):
    missing = original.keys() - installed.keys()
    changed = [p for p, h in original.items() if p in installed and h != installed[p]]
    extra = installed.keys() - original.keys()
    check(not missing and not changed and not extra,
          f"Installer mismatch. Missing {sorted(missing)[:4]}, changed {changed[:4]}, additional {sorted(extra)[:4]}")
    check(archive in original and original[archive][0] not in ("link", hashlib.sha256(b"").hexdigest()),
          "Missing, linked or empty application archive: " + archive)
    return len(original)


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
                mode = item.external_attr >> 16
                if stat.S_ISLNK(mode):
                    check(item.file_size <= 4096, "Oversize ZIP link " + key)
                    hashes[key] = ("link", stream.read().decode("utf8"))
                else:
                    check(stat.S_IFMT(mode) in (0, stat.S_IFREG), "Unexpected ZIP file type " + key)
                    hashes[key] = (digest(stream), bool(mode & stat.S_IXUSR))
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


def compare_linux(source, payload):
    # Include Electron libraries and locales, but skip new AppImage integration roots.
    original = snapshot(source)
    binary = next((name for name in ("live-translate", "vocalume", "VocaLume") if name in original), None)
    check(binary and one(source, binary).stat().st_mode & stat.S_IXUSR, "Missing or non-executable Linux application")
    roots = {key.split("/", 1)[0] for key in original}
    return compare(original, snapshot(payload, roots))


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
    counts = []
    with tempfile.TemporaryDirectory(dir=os.environ["RUNNER_TEMP"]) as tmp:
        root = Path(tmp)
        if sys.platform == "darwin":
            original = snapshot(Path(os.environ["MAC_APP"]))
            archive = "Contents/Resources/app.asar"
            with mount(one(base, "*.dmg"), root / "mounted") as app:
                counts.append(compare(original, snapshot(app), archive))
            counts.append(compare(original, mac_zip(one(base, "*-mac.zip")), archive))
        elif sys.platform == "win32":
            counts.append(compare(snapshot(base / "win-unpacked"), snapshot(windows_files(base, root))))
        elif sys.platform == "linux":
            image = one(base, "*.AppImage")
            payload = root / "payload"
            subprocess.run(["unsquashfs", "-no-progress", "-processors", "2", "-offset",
                            str(linux_offset(image)), "-d", str(payload), str(image)], check=True)
            counts.append(compare_linux(base / "linux-unpacked", payload))
        else:
            raise ValueError("Unsupported CI platform")
    # Only report success after all formats, detach and temporary cleanup succeed.
    for count in counts:
        print("VerifiedPayload", count, "files and links", flush=True)


if __name__ == "__main__":
    main()
