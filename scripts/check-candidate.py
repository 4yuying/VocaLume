"""Check files produced by a single build job before uploading them to Actions."""
import hashlib
import json
from pathlib import Path
import plistlib
import stat
import sys
import unicodedata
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


def check_windows_header(binary):
    require(binary.read(2) == b"MZ", "Missing Windows executable header")
    # NSIS can use a 32-bit launcher even when the embedded application is x64.
    binary.seek(60)
    binary.seek(int.from_bytes(binary.read(4), "little"))
    require(binary.read(4) == b"PE\0\0", "Missing Windows PE signature")


def check_appimage_header(header):
    require(header[:6] == b"\x7fELF\x02\x01" and header[8:11] == b"AI\x02" and header[18:] == b">\0",
            "Invalid x64 AppImage")


def check_browser_layout(suffix, source, manifest, entries):
    """Validate the produced ZIP against the source, including files outside manifest.json."""
    variant = suffix.lstrip("-") or "universal"
    seen, files = set(), set()
    for entry in entries:
        name = entry.filename
        path = name[:-1] if entry.is_dir() else name
        key = unicodedata.normalize("NFC", path).casefold()
        # ZIP names are POSIX even on Windows. Do not let an alias mask a file.
        require(entry.orig_filename == name and "\\" not in name and
                all(part not in ("", ".", "..") for part in path.split("/")),
                f"Invalid {variant} ZIP path {name!r}")
        require(key not in seen, f"Ambiguous {variant} ZIP path {name!r}")
        seen.add(key)
        mode = stat.S_IFMT(entry.external_attr >> 16)
        require(mode in (0, stat.S_IFDIR if entry.is_dir() else stat.S_IFREG),
                f"Unexpected {variant} ZIP file type for {name!r}")
        if not entry.is_dir() and entry.file_size > 0:
            files.add(name)

    expected = dict(source["background"])
    if suffix == "-firefox":
        expected["scripts"] = [expected.pop("service_worker")]
    require(manifest["background"] == expected, f"Wrong {variant} background")
    for field in ("action", "icons", "content_scripts", "web_accessible_resources"):
        require(manifest.get(field) == source.get(field), f"Wrong {variant} {field}")

    required = {"popup.js", "native-client.mjs", "reader/ocr-frame.mjs", "reader/ocr-engine.mjs"}
    mac = {"desktop/install-mac.cjs", "desktop/capture-lease.mjs"}
    if suffix == "-firefox":
        require(not any(name.startswith("desktop/") for name in seen), "Desktop setup in Firefox ZIP")
    else:
        required.update(("desktop/install-windows.ps1", "desktop/windows-host.cjs"))
        if suffix == "-windows":
            mac.update(("desktop/install.py", "desktop/host.py", "desktop/relay.py",
                        "desktop/requirements.txt", "desktop/translation_support.py"))
            require(not mac.intersection(seen), "Mac setup in Windows ZIP")
        else:
            required.update(mac)
    require(not (required - files), f"Missing or empty {variant} files {sorted(required - files)}")


def check_browser(suffix):
    item = one(f"vocalume-extension{suffix}.zip")
    with ZipFile(item) as archive:
        require(archive.testzip() is None, f"Invalid ZIP {item}")
        manifest = json.loads(archive.read("manifest.json"))
        require(manifest["version"] == version, f"Wrong browser version in {item}")
        entries = set(archive.namelist())
        background = manifest["background"]
        workers = background["scripts"] if suffix == "-firefox" else [background["service_worker"]]
        require(isinstance(workers, list) and workers, f"Missing background scripts in {item}")
        action = manifest["action"]
        files = [*workers, action["default_popup"], *manifest["icons"].values(), *action["default_icon"].values()]
        for group in manifest["content_scripts"]:
            files.extend((*group.get("js", []), *group.get("css", [])))
        for group in manifest.get("web_accessible_resources", []):
            files.extend(group["resources"])
        for file in files:
            require(file in entries, f"Missing {file} in {item}")
            require(archive.getinfo(file).file_size > 0, f"Empty {file} in {item}")
        for file in ("popup.css", "player-audio.js", "float-caption.js"):
            require(archive.read(file) == (root / "extension" / file).read_bytes(),
                    f"Outdated {file} in {item}")
        return manifest, archive.infolist()


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[1]
    source = json.loads((root / "extension/manifest.json").read_text(encoding="utf-8"))
    version = source["version"]
    target, folder = sys.argv[1:]
    directory = Path(folder)
    if target == "extension":
        for suffix in ("", "-windows", "-firefox"):
            check_browser_layout(suffix, source, *check_browser(suffix))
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
            check_windows_header(binary)
    elif target == "Linux":
        with one(f"VocaLume-{version}.AppImage").open("rb") as binary:
            check_appimage_header(binary.read(20))
    else:
        raise ValueError("Unknown candidate target")
