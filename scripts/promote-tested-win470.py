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
tag = "4.7.0"
windows_name = "VocaLume.Setup.4.7.0.exe"
names = (windows_name, "release-manifest.json", "SHA256SUMS.txt")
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
    run_id = "47864733663"
    tested_commit = "b11fbc8f0cedf8d91c4e544d2b616112f9b4113c"
    build = json.loads(run("api", f"{repo}/actions/runs/{run_id}"))
    artifact = json.loads(run("api", f"{repo}/actions/artifacts/16078984585"))
    assert build["conclusion"] == "success" and build["head_sha"] == tested_commit
    assert artifact["workflow_run"]["id"] == int(run_id)
    assert artifact["workflow_run"]["head_sha"] == tested_commit and not artifact["expired"]
    manifest["windowsSenseVoiceReplacement"] = {
        "commit": tested_commit,
        "mergedCommit": "a26152f494b5442957d0885b90a0d91edec5a207",
        "workflow": build["html_url"],
        "artifactId": artifact["id"],
        "signed": False,
        "scope": "Bundled 7-Zip extractor and fresh-install SenseVoice Cantonese caption test",
        "replaces": [windows_name]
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
    for name in ("release-manifest.json", "SHA256SUMS.txt"):
        assert original[name]["digest"] == "sha256:" + digest(root / "metadata" / name), name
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
