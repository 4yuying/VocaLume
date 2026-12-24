"""Check files produced by a single build job before uploading them to Actions."""
import hashlib
import json
from pathlib import Path
import plistlib
import sys
from zipfile import ZipFile


def require(ok, message):
    if not ok:
        raise ValueError(message)


def one(pattern):
    matches = list(directory.glob(pattern))
    require(len(matches) == 1, f"Expected one {pattern}, found {matches}")
    item = matches[0]
    require(item.stat().st_size > 1000, f"Empty artifact {item.name}")
    digest = hashlib.sha256()
    with item.open("rb") as file:
        for block in iter(lambda: file.read(1024 * 1024), b""):
            digest.update(block)
    print(f"{digest.hexdigest()}  {item.name}")
    return item


def check_browser(suffix):
    item = one(f"vocalume-extension{suffix}.zip")
    with ZipFile(item) as archive:
        require(archive.testzip() is None, f"Invalid ZIP {item}")
        manifest = json.loads(archive.read("manifest.json"))
        require(manifest["version"] == version, f"Wrong browser version in {item}")
        entries = set(archive.namelist())
        for group in manifest["content_scripts"]:
            for script in (*group.get("js", []), *group.get("css", [])):
                require(script in entries, f"Missing {script} in {item}")
        for file in ("popup.css", "player-audio.js", "float-caption.js"):
            require(archive.read(file) == (root / "extension" / file).read_bytes(),
                    f"Outdated {file} in {item}")


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[1]
    version = json.loads((root / "extension/manifest.json").read_text(encoding="utf-8"))["version"]
    target, folder = sys.argv[1:]
    directory = Path(folder)
    if target == "extension":
        for suffix in ("", "-windows", "-firefox"):
            check_browser(suffix)
    elif target in ("macOS-Apple-Silicon", "macOS-Intel"):
        arm = target == "macOS-Apple-Silicon"
        stem = f"VocaLume-{version}" + ("-arm64" if arm else "")
        with ZipFile(one(stem + "-mac.zip")) as archive:
            info = plistlib.loads(archive.read("VocaLume.app/Contents/Info.plist"))
            require(info["CFBundleShortVersionString"] == version, "Incorrect Mac version")
            cpu = 0x100000C if arm else 0x1000007
            with archive.open("VocaLume.app/Contents/MacOS/" + info["CFBundleExecutable"]) as binary:
                require(binary.read(8) == bytes.fromhex("cffaedfe") + cpu.to_bytes(4, "little"),
                        "Incorrect Mach-O architecture")
            require(archive.testzip() is None, "Invalid Mac ZIP")
        with one(stem + ".dmg").open("rb") as dmg:
            dmg.seek(-512, 2)
            require(dmg.read(4) == b"koly", "Missing DMG trailer")
    elif target == "Windows":
        package = one("*.exe")
        require(package.name.replace(" ", ".") == f"VocaLume.Setup.{version}.exe", "Wrong installer name")
        with package.open("rb") as binary:
            require(binary.read(2) == b"MZ", "Missing Windows executable header")
    elif target == "Linux":
        with one(f"VocaLume-{version}.AppImage").open("rb") as binary:
            header = binary.read(20)
            require(header[:4] == b"\x7fELF" and header[8:11] == b"AI\x02" and header[18:] == b">\0",
                    "Invalid x64 AppImage")
    else:
        raise ValueError("Unknown candidate target")
