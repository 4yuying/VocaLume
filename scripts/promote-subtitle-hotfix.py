from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from time import sleep

repo = "4yuying/VocaLume"
tag = "4.7.0"
api = f"repos/{repo}"
run_id = os.environ["TESTED_RUN"]
commit = os.environ["TESTED_SHA"]
suffix = commit[:7]
root = Path("subtitle-release")
original_dir = root / "original"
candidate_dir = root / "candidate"
template = "VocaLume-OBS-Browser-Scene-4.7.0.json"
manifest_name = "release-manifest.json"
checksums_name = "SHA256SUMS.txt"
desktop_names = (
    "VocaLume-4.7.0-arm64.dmg", "VocaLume-4.7.0-arm64-mac.zip",
    "VocaLume-4.7.0.dmg", "VocaLume-4.7.0-mac.zip",
    "VocaLume-4.7.0.AppImage", "VocaLume.Setup.4.7.0.exe",
)
required_artifacts = {
    "desktop-macOS-Apple-Silicon", "desktop-macOS-Intel",
    "desktop-Linux", "desktop-Windows",
}
replacement_names = (*desktop_names, manifest_name, checksums_name)
all_names = (*desktop_names, template, manifest_name, checksums_name)
notes = """### 4.7.0 字幕視窗與 OBS 修復 / Subtitle-window and OBS hotfix

Windows、Linux 與 macOS 的安裝包已更新。字幕視窗可拖移、從邊角縮放，並記住位置與尺寸。OBS 可匯入 `VocaLume-OBS-Browser-Scene-4.7.0.json`，在預覽選取字幕來源後拖移或縮放。

The Windows, Linux, and macOS installers include the subtitle placement and resize fixes. To set up OBS, import `VocaLume-OBS-Browser-Scene-4.7.0.json`, select the caption source, and move or resize it in the preview.

"""


def gh(*args):
    return subprocess.check_output(["gh", *args], text=True)


def digest(path):
    with path.open("rb") as stream:
        return "sha256:" + hashlib.file_digest(stream, "sha256").hexdigest()


def release():
    data = json.loads(gh("api", f"{api}/releases/tags/{tag}"))
    if data["draft"] or data.get("immutable"):
        raise RuntimeError("The release is not editable")
    return data, {asset["name"]: asset for asset in data["assets"]}


def rename(asset, name):
    gh("api", "--method", "PATCH", f'{api}/releases/assets/{asset["id"]}', "-f", f"name={name}")


def verified_candidate():
    build = json.loads(gh("api", f"{api}/actions/runs/{run_id}"))
    if (build["conclusion"], build["head_sha"], build["path"]) != ("success", commit, ".github/workflows/beta.yml"):
        raise RuntimeError("Candidate must come from the successful exact-commit build")
    entries = json.loads(gh("api", f"{api}/actions/runs/{run_id}/artifacts"))["artifacts"]
    artifacts = {entry["name"]: entry for entry in entries if entry["name"] in required_artifacts}
    if set(artifacts) != required_artifacts or any(entry["expired"] or not entry["digest"] for entry in artifacts.values()):
        raise RuntimeError("Verified desktop artifacts are missing")
    return build, artifacts


def prepare():
    build, artifacts = verified_candidate()
    _, before = release()
    if template in before:
        raise RuntimeError("OBS template already exists on the release")
    original_dir.mkdir(parents=True)
    candidate_dir.mkdir()
    for name in sorted(before):
        if not re.fullmatch(r"sha256:[a-f0-9]{64}", before[name]["digest"] or ""):
            raise RuntimeError(f"Missing release checksum for {name}")
    def backup(name):
        for attempt in range(3):
            try:
                gh("release", "download", tag, "-R", repo, "--pattern", name, "-D", str(original_dir), "--clobber")
                break
            except subprocess.CalledProcessError:
                if attempt == 2:
                    raise
                sleep(15 * (attempt + 1))
        if before[name]["digest"] != digest(original_dir / name):
            raise RuntimeError(f"The previous asset changed during the backup: {name}")

    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(backup, replacement_names))
    (root / "original-assets.json").write_text(json.dumps(before))
    downloads = root / "artifacts"
    for file in downloads.glob("*/*"):
        name = file.name.replace(" ", ".")
        if name in desktop_names:
            file.rename(candidate_dir / name)
    if {file.name for file in candidate_dir.iterdir()} != set(desktop_names):
        raise RuntimeError("Installer filenames do not match the release")
    scene_path = "desktop-app/src/renderer/components/settings/obs-browser-scene.json"
    scene = subprocess.check_output(["git", "show", f"{commit}:{scene_path}"])
    json.loads(scene)
    (candidate_dir / template).write_bytes(scene)

    manifest = json.loads((original_dir / manifest_name).read_text())
    manifest["desktopSubtitleAndObsReplacement"] = {
        "commit": commit,
        "workflow": build["html_url"],
        "artifactIds": {name: entry["id"] for name, entry in sorted(artifacts.items())},
        "signed": False,
        "scope": "Desktop subtitle dragging, resizing, and saved placement, and OBS Browser Source layout",
        "replaces": list(desktop_names),
        "adds": [template],
        "supersedesAssets": {name: before[name]["digest"] for name in desktop_names},
    }
    (candidate_dir / manifest_name).write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
    checksums = {
        **{name: asset["digest"] for name, asset in before.items() if name not in replacement_names},
        **{name: digest(candidate_dir / name) for name in all_names if name != checksums_name},
    }
    (candidate_dir / checksums_name).write_text("".join(
        f"{value.removeprefix('sha256:')}  {name}\n" for name, value in sorted(checksums.items())
    ))


def promote():
    verified_candidate()
    before = json.loads((root / "original-assets.json").read_text())
    release_info, live = release()
    if {name: entry["id"] for name, entry in live.items()} != {name: entry["id"] for name, entry in before.items()}:
        raise RuntimeError("Release assets changed after backup")
    names = {name: f"_{suffix}-candidate-{name}" for name in all_names}
    staged_dir = root / "upload"
    staged_dir.mkdir()
    for name, staged_name in names.items():
        path = staged_dir / staged_name
        os.link(candidate_dir / name, path)
        gh("release", "upload", tag, str(path), "-R", repo)
    _, live = release()
    for name, staged_name in names.items():
        asset = live[staged_name]
        if asset["state"] != "uploaded" or asset["digest"] != digest(candidate_dir / name):
            raise RuntimeError(f"GitHub digest mismatch: {name}")
    if any(live[name]["id"] != entry["id"] for name, entry in before.items()):
        raise RuntimeError("Original assets changed during upload")

    undo = []
    try:
        for name, staged_name in names.items():
            if name in before:
                rename(before[name], f"_{suffix}-superseded-{name}")
                undo.append((before[name], name))
            rename(live[staged_name], name)
            undo.append((live[staged_name], staged_name))
        _, final = release()
        for name, staged_name in names.items():
            if final[name]["id"] != live[staged_name]["id"] or final[name]["digest"] != digest(candidate_dir / name):
                raise RuntimeError(f"Promotion verification failed: {name}")
        notes_file = root / "notes.md"
        notes_file.write_text(notes + (release_info["body"] or ""))
        gh("release", "edit", tag, "-R", repo, "--notes-file", str(notes_file))
    except Exception:
        for asset, name in reversed(undo):
            rename(asset, name)
        raise

    for name in replacement_names:
        gh("api", "--method", "DELETE", f'{api}/releases/assets/{before[name]["id"]}')
    _, final = release()
    expected = (set(before) - set(replacement_names)) | set(all_names)
    if set(final) != expected:
        raise RuntimeError("Unexpected release asset list")
    for name in all_names:
        print(name, final[name]["digest"], flush=True)


if __name__ == "__main__":
    {"prepare": prepare, "promote": promote}[sys.argv[1]]()
