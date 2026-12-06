import hashlib
import os
import json
import re
from pathlib import Path
import subprocess
import sys

root = Path(sys.argv[1])
release = root / "release"
repo = "repos/4yuying/VocaLume"
tag = "4.6.9"
names = ("VocaLume-4.6.9-arm64.dmg", "VocaLume-4.6.9-arm64-mac.zip",
         "vocalume-extension.zip", "vocalume-extension-windows.zip", "vocalume-extension-firefox.zip",
         "release-manifest.json", "SHA256SUMS.txt")
revision = os.environ["GITHUB_SHA"]
suffix = revision[:7]


def run(*args):
    return subprocess.check_output(["gh", *args], text=True)


def assets():
    return {asset["name"]: asset for asset in json.loads(run("api", f"{repo}/releases/tags/{tag}"))["assets"]}


def digest(path):
    value = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            value.update(block)
    return value.hexdigest()


def rename(asset, name):
    run("api", "--method", "PATCH", f'{repo}/releases/assets/{asset["id"]}', "-f", f"name={name}")


def main():
    manifest = json.loads((root / "metadata" / "release-manifest.json").read_text())
    def build_provenance(variable):
        run_id = os.environ[variable]
        build = json.loads(run("api", f"{repo}/actions/runs/{run_id}"))
        assert build["conclusion"] == "success", build["conclusion"]
        return {"commit": build["head_sha"], "workflow": build["html_url"]}
    manifest["macOSArm64Replacement"] = {
        **build_provenance("MAC_BUILD"),
        "architecture": "arm64",
        "signed": False,
        "scope": "Apple SpeechTranscriber built and checked with the macOS 26 SDK",
        "replaces": list(names[:2])
    }
    manifest["firefoxReplacement"] = {
        **build_provenance("EXTENSION_BUILD"),
        "signed": False,
        "scope": "Reader entry points, unsupported tab audio guidance, and Twitch translation wording",
        "replaces": list(names[2:5])
    }
    (release / "release-manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
    checksums = (root / "metadata" / names[-1]).read_text()
    for name in names[:-1]:
        checksums, count = re.subn(r"(?m)^[a-f0-9]{64}(?= [ *]" + re.escape(name) + r"$)", digest(release / name), checksums)
        assert count == 1, name
    (release / names[-1]).write_text(checksums)

    stage = root / "staged"
    stage.mkdir(exist_ok=True)
    staged_names = {name: f"_{suffix}-candidate-{name}" for name in names}
    for name in names:
        target = stage / staged_names[name]
        if not target.exists():
            os.link(release / name, target)
    original = assets()
    for name in names:
        if staged_names[name] not in original:
            subprocess.run(["gh", "release", "upload", tag, str(stage / staged_names[name]), "-R", "4yuying/VocaLume"], check=True)
    current = assets()
    for name in names:
        candidate = current[staged_names[name]]
        assert candidate["state"] == "uploaded", name
        assert candidate["digest"] == "sha256:" + digest(release / name), name
        assert original[name]["id"] == current[name]["id"], name

    changed = []
    try:
        for name in names:
            before, after = original[name], current[staged_names[name]]
            rename(before, f"_{suffix}-superseded-{name}")
            changed.append((before, name))
            rename(after, name)
            changed.append((after, staged_names[name]))
        final = assets()
        for name in names:
            assert final[name]["id"] == current[staged_names[name]]["id"], name
            print(name, final[name]["digest"], flush=True)
    except Exception:
        for asset, name in reversed(changed):
            rename(asset, name)
        raise
    for name in names:
        run("api", "--method", "DELETE", f'{repo}/releases/assets/{original[name]["id"]}')


if __name__ == "__main__":
    main()
