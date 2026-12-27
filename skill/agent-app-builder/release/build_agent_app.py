"""Build immutable native/Skill artifacts and bind them to an MF build."""
import base64
import json
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile

from utils.app_files import (COMPONENTS, NAME, VERSION, command, file_hash, git_head, invoke_maker,
                             platform_name, read, require, sha, verify_file, write)
from utils.platform_client import call, origin, page


def project(root):
    m = read(root / "agent-app.json")
    require(m["schemaVersion"] == 1 and NAME.fullmatch(m["name"]) and len(m["name"]) <= 58,
            "Invalid app name or schema version.")
    require(m["title"].strip() and m["title"].isprintable() and len(m["title"].encode()) <= 256,
            "Use a short single-line title.")
    require(VERSION.fullmatch(m["version"]), "Use a numeric X.Y.Z version.")
    selected = m["components"]
    require(isinstance(selected, list) and selected and set(selected) <= set(COMPONENTS)
            and len(selected) == len(set(selected)), "Select one or more components without duplicates.")
    for part in selected:
        path = root / ("local-runtime" if part == "daemon" else part)
        require(path.is_dir() and not path.is_symlink(), "Missing local component: " + part)
    return m


def worker(root):
    path = root / "local-runtime"
    metadata = json.loads(command(["cargo", "metadata", "--no-deps", "--locked", "--format-version", "1"], path))
    bins = [(p["version"], t["name"]) for p in metadata["packages"]
            for t in p["targets"] if "bin" in t["kind"]]
    require(len(bins) == 1 and VERSION.fullmatch(bins[0][0]), "Expose one versioned Rust binary in local-runtime.")
    return bins[0]


def check(root):
    m = project(root)
    if "page" in m["components"]:
        require(read(root / "page/package.json")["recruitmentPage"]["name"] == m["name"],
                "Keep the page and app names aligned.")
        page("check" if (root / "page/node_modules").is_dir() else "build", root / "page")
    if "skill" in m["components"]:
        invoke_maker("project/scripts/validate_skill_project.py", "--repo", root / "skill")
    if "daemon" in m["components"]:
        worker(root)
        subprocess.run(["cargo", "check", "--locked"], cwd=root / "local-runtime", check=True)
    return {"checked": m["components"]}


def preview(file, budget):
    text = file.read_bytes()[:budget].decode("utf-8", "ignore").strip()
    require(text, "Add a description in " + file.name)
    return text


def package_skill(root, stage):
    folder = root / "skill"
    release = invoke_maker("release/scripts/build_skill_artifact.py", "--repo", folder)
    art = folder / "dist" / release["asset"]
    verify_file(art, release)
    # A broad artifactPaths entry must never pick up ignored private files.
    tracked = set(command(["git", "ls-files", "-z"], folder).split("\0"))
    with tarfile.open(art, "r:gz") as archive:
        for file in archive:
            require(file.isfile() and file.name.startswith("package/") and file.name[8:] in tracked,
                    "Only committed regular files can enter a Skill archive: " + file.name)
    shutil.copyfile(art, stage / "skill.tgz")
    return {k: release[k] for k in ("name", "version", "repository", "sha256", "size")} | {
        "preview": preview(folder / "SKILL.md", 16384)}


def package_daemon(root, stage):
    folder = root / "local-runtime"
    version, name = worker(root)
    target = root / ".agent-app/target"
    subprocess.run(["cargo", "build", "--release", "--locked", "--target-dir", target, "--bin", name],
                   cwd=folder, check=True)
    file = stage / "daemon"
    shutil.copyfile(target / "release" / name, file)
    return {"version": version, "platform": platform_name(), "protocol": 1,
            "size": file.stat().st_size, "sha256": file_hash(file),
            "preview": preview(folder / "README.md", 8192)}


def build(root):
    m = project(root)
    commit = git_head(root)
    parts = {}
    out = root / ".agent-app/releases" / m["version"]
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out.parent) as tmp:
        stage = Path(tmp) / "artifact"
        stage.mkdir()
        if "page" in m["components"]:
            page("build", root / "page")
            info = read(root / "page/.recruitment/build.json")
            require(read(root / "page/package.json")["recruitmentPage"]["name"] == m["name"],
                    "Keep the page and app names aligned.")
            parts["page"] = {"version": sha(json.dumps(info["files"], sort_keys=True).encode())[:24]}
            shutil.copytree(root / "page/dist", stage / "page")
        if "skill" in m["components"]:
            parts["skill"] = package_skill(root, stage)
        if "daemon" in m["components"]:
            parts["daemon"] = package_daemon(root, stage)
        for part in parts.values():
            require(part.get("size", 1) <= 32 * 1024 * 1024, "Each local component must be at most 32 MiB.")
        require(git_head(root) == commit, "Source changed while building.")
        manifest = {k: m[k] for k in ("name", "title", "version", "schemaVersion")}
        manifest.update(sourceCommit=commit, components=parts)
        write(stage / "manifest.json", manifest)
        if out.exists():
            require(read(out / "manifest.json") == manifest, "Already built. Increment the app version for new source.")
            verify_artifacts(out, manifest)
        else:
            stage.rename(out)
    return {"artifact": str(out), "components": list(parts), "sourceCommit": commit}


def verify_artifacts(path, m):
    for key, filename in (("skill", "skill.tgz"), ("daemon", "daemon")):
        if key in m["components"]:
            verify_file(path / filename, m["components"][key])
    if "page" in m["components"]:
        files = read(path.parents[2] / "page/.recruitment/build.json")["files"]
        require(sha(json.dumps(files, sort_keys=True).encode())[:24] == m["components"]["page"]["version"],
                "The page has changed. Build the current version again.")
        for item in files:
            verify_file(path / "page" / item["path"], item)


def publish(root):
    config = project(root)
    path = root / ".agent-app/releases" / config["version"]
    m = read(path / "manifest.json")
    require(git_head(root) == m["sourceCommit"], "Build this commit before publishing.")
    verify_artifacts(path, m)
    # Keep a local receipt even if activation has to be resumed later.
    parts = m["components"]
    if "page" in parts:
        page("publish", root / "page", "--version", parts["page"]["version"])
        page("verify", root / "page")
        page_info = read(root / "page/.recruitment/publication.json")
        require(page_info["workspaceUrl"].startswith(origin() + "/"), "Page origin changed during publication.")
        parts["page"]["buildId"] = page_info["buildId"]
    saved = call("begin", m)
    if not saved["ready"]:
        step = saved["chunkSize"]
        for key, filename in (("skill", "skill.tgz"), ("daemon", "daemon")):
            if key not in parts:
                continue
            with (path / filename).open("rb") as stream:
                for i, block in enumerate(iter(lambda: stream.read(step), b"")):
                    response = call("upload", {"releaseId": saved["id"], "component": key, "part": i,
                                               "content": base64.b64encode(block).decode()})
                    require(response["part"] == i and response["received"] == len(block), "Incomplete upload.")
        saved = call("publish", {"releaseId": saved["id"]})
    require(saved["manifest"] == m and saved["ready"], "Published release mismatch.")
    saved.update(userId=saved["publisher"], origin=origin())
    if "page" in parts:
        saved.update(assetPath=page_info["assetPath"], url=page_info["workspaceUrl"])
    else:
        saved.update(url=origin() + "/agent-apps?app=" + saved["id"])
    write(root / ".agent-app/publication.json", saved)
    return saved, path
