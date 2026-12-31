"""Check files produced by a single build job before uploading them to Actions."""
import hashlib
import json
from pathlib import Path
import plistlib
import re
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile


def require(ok, message):
    if not ok:
        raise ValueError(message)


def one(pattern):
    matches = list(directory.glob(pattern))
    require(len(matches) == 1, f"Expected one {pattern}, found {matches}")
    item = matches[0]
    require(item.stat().st_size > 1000, f"Empty artifact {item.name}")
    with item.open("rb") as file:
        print(f"{digest(file)}  {item.name}")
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
        require(len(entries) == len(archive.namelist()), f"Duplicate ZIP entries in {item}")
        for file in ("popup.css", "player-audio.js", "float-caption.js", "reader/content.js"):
            require(file in entries, f"Missing {file} in {item}")
        generated = {"INSTALL.md", "PRIVACY.md", "THIRD_PARTY_NOTICES.md", "LICENSE"}
        if suffix == "-firefox":
            generated.add("manifest.json")
        for file in entries - generated:
            if file.endswith("/"):
                continue
            require(not file.startswith("/") and ".." not in Path(file).parts, f"Invalid path {file}")
            require(archive.read(file) == (root / "extension" / file).read_bytes(),
                    f"Outdated {file} in {item}")


def digest(stream):
    result = hashlib.sha256()
    for block in iter(lambda: stream.read(1024 * 1024), b""):
        result.update(block)
    return result.hexdigest()


def compare_payload(source, installed, files):
    for name in files:
        with (source / name).open("rb") as expected, (installed / name).open("rb") as actual:
            require(digest(expected) == digest(actual), f"Installer changed {name}")
    print(f"Matched {len(files)} runtime and license files in {installed.name}")


def check_installer(package, windows):
    # Extract data only. Never start an installer to inspect it.
    runtime = "VocaLume.exe" if windows else "live-translate"
    source = directory / ("win-unpacked" if windows else "linux-unpacked")
    files = [runtime, "resources/app.asar", *["resources/" + name for name in legal]]
    with TemporaryDirectory() as tmp:
        payload = Path(tmp) / "payload"
        if windows:
            subprocess.run(["7z", "e", "-o" + tmp, str(package), "-r", "app-64.7z"], check=True)
            inner = Path(tmp) / "app-64.7z"
            subprocess.run(["7z", "t", str(inner)], check=True)
            subprocess.run(["7z", "x", "-o" + str(payload), str(inner), *map(Path, files)], check=True)
        else:
            with package.open("rb") as binary:
                header = binary.read(4 * 1024 * 1024)
            offset, = [m.start() for m in re.finditer(b"hsqs", header)
                       if header[m.start() + 28:m.start() + 30] == bytes([4, 0])]
            subprocess.run(["unsquashfs", "-no-progress", "-offset", str(offset), "-d", str(payload),
                            str(package), *files, "AppRun", "live-translate.desktop"], check=True)
            require((payload / "AppRun").is_file(), "Missing AppRun")
            require(f"X-AppImage-Version={version}" in (payload / "live-translate.desktop").read_text(),
                    "Incorrect AppImage version")
        compare_payload(source, payload, files)


def check_mac_payload(stem, arm):
    app = "VocaLume.app"
    source = directory / ("mac-arm64" if arm else "mac") / app / "Contents"
    files = ["MacOS/VocaLume", "Resources/app.asar", *["Resources/" + name for name in legal]]
    with ZipFile(directory / (stem + "-mac.zip")) as archive:
        for name in files:
            with (source / name).open("rb") as expected, archive.open(f"{app}/Contents/{name}") as actual:
                require(digest(expected) == digest(actual), f"Mac ZIP changed {name}")
    dmg = str(directory / (stem + ".dmg"))
    subprocess.run(["hdiutil", "verify", dmg], check=True)
    with TemporaryDirectory() as tmp:
        subprocess.run(["hdiutil", "attach", "-readonly", "-nobrowse", "-mountpoint", tmp, dmg], check=True)
        try:
            installed = Path(tmp) / app
            subprocess.run(["codesign", "--verify", "--deep", "--strict", str(installed)], check=True)
            compare_payload(source, installed / "Contents", files)
        finally:
            subprocess.run(["hdiutil", "detach", tmp], check=True)


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[1]
    version = json.loads((root / "extension/manifest.json").read_text(encoding="utf-8"))["version"]
    legal = ["legal/VOCALUME-LICENSE.txt", "legal/UPSTREAM-MIT-LICENSE.txt",
             "legal/THIRD_PARTY_NOTICES.md", "legal/SILERO-VAD-ISC-MIT.txt"]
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
        check_mac_payload(stem, arm)
    elif target == "Windows":
        package = one("*.exe")
        require(package.name.replace(" ", ".") == f"VocaLume.Setup.{version}.exe", "Wrong installer name")
        with package.open("rb") as binary:
            require(binary.read(2) == b"MZ", "Missing Windows executable header")
        check_installer(package, True)
    elif target == "Linux":
        package = one(f"VocaLume-{version}.AppImage")
        with package.open("rb") as binary:
            header = binary.read(20)
            require(header[:4] == b"\x7fELF" and header[8:11] == b"AI\x02" and header[18:] == b">\0",
                    "Invalid x64 AppImage")
        check_installer(package, False)
    else:
        raise ValueError("Unknown candidate target")
