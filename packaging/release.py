"""Build and distribute Recruitment Superpower components through the configured HTTPS channel."""
import argparse
import base64
import fcntl
import gzip
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parents[1]
SKILL = ROOT / "skill/recruitment-superpower"


def run(*args, **kwargs):
    return subprocess.run(args, check=True, **kwargs)


def read(path):
    return json.loads(Path(path).read_text())


def write(path, value):
    Path(path).write_text(json.dumps(value, indent=2) + "\n")


def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def lifecycle():
    path = SKILL / "setup/scripts/manage_skill_installation.py"
    spec = importlib.util.spec_from_file_location("recruitment_installer", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def validate_source():
    config = read(ROOT / "release.json")
    metadata = read(SKILL / "skill-project.json")
    assert config["package"] == metadata["name"] == "recruitment-superpower"
    assert config["components"]["skill"] == metadata["version"]
    assert config["components"] == metadata["componentVersions"]
    for path in SKILL.rglob("SKILL.md"):
        text = path.read_text()
        if path == SKILL / "SKILL.md":
            assert text.startswith("---\nname: recruitment-superpower\n")
        else:
            assert not text.startswith("---")
            assert (path.parent / "AGENTS.md").is_file()
        assert "/Users/" not in text and "/home/" not in text
    for folder in ("setup", "semantics", "action"):
        assert (SKILL / folder / "SKILL.md").is_file()
    assert (SKILL / "local-runtime/Cargo.toml").is_file()
    assert not (ROOT / ".agents/skills/ats-workspace/SKILL.md").exists()
    return config, metadata


def archive(path, files):
    with path.open("xb") as output, gzip.GzipFile(fileobj=output, mode="wb", mtime=0, filename="") as compressed:
        with tarfile.open(fileobj=compressed, mode="w") as bundle:
            for name, source in sorted(files.items()):
                info = tarfile.TarInfo("package/" + name)
                content = Path(source).read_bytes()
                info.size = len(content)
                info.mode = 0o755 if os.access(source, os.X_OK) else 0o644
                bundle.addfile(info, io.BytesIO(content))


def excluded(path):
    return (path.name == "AGENTS.md" or path.suffix == ".pyc"
            or any(part in ("__pycache__", "tests", "docs", ".git") for part in path.parts))


def artifact(path, base_url):
    return {"url": base_url + "/" + path.name, "size": path.stat().st_size, "sha256": digest(path)}


def reuse_runtime(config, output, targets, manifest_url):
    """Preserve unchanged native bytes and provenance during a Skill-only release."""
    client = lifecycle()
    previous, _ = client.verified_manifest(manifest_url)
    runtime = previous["components"]["runtime"]
    if runtime["version"] != config["components"]["runtime"]:
        raise ValueError("Only the configured unchanged runtime version can be reused.")
    artifacts = {}
    for target in targets:
        original = runtime["artifacts"][target]
        content = client.download(original["url"])
        if len(content) != original["size"] or hashlib.sha256(content).hexdigest() != original["sha256"]:
            raise ValueError("Reused runtime size or checksum is invalid.")
        path = output / f"recruitment-superpower-runtime-{runtime['version']}-{target}.tgz"
        path.write_bytes(content)
        artifacts[target] = artifact(path, config["provider"]["baseUrl"] + "/versions/" + config["version"])
    return {"version": runtime["version"], "sourceCommit": runtime["sourceCommit"], "artifacts": artifacts}


def skill_files(metadata):
    """Collect the consumer module tree and its canonical, module-owned SDK."""
    files = {}
    for entry in metadata["artifactPaths"]:
        source = SKILL / entry
        for item in source.rglob("*") if source.is_dir() else [source]:
            if item.is_file() and not excluded(item.relative_to(SKILL)):
                if item.is_symlink():
                    raise ValueError("Skill source cannot contain artifact symlinks.")
                files[item.relative_to(SKILL).as_posix()] = item
    # The builder SDK and ATS consume one canonical contract engine.
    for source in (ROOT / "page-runtime/contracts").glob("*.ts"):
        files["builder/page/sdk/" + source.name] = source
    return files


def build(output, targets, runtime_manifest=None):
    if not (ROOT / ".git").is_dir():
        raise ValueError("Build releases only from the primary ATS checkout; worktrees are forbidden.")
    config, metadata = validate_source()
    commit = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    dirty = subprocess.check_output(["git", "status", "--porcelain"], cwd=ROOT, text=True)
    if dirty.strip():
        raise ValueError("Commit a clean source tree before building artifacts.")
    if output.exists():
        raise ValueError("Use a new release output directory.")
    output.mkdir(parents=True)
    skill_archive = output / f"recruitment-superpower-skill-{config['components']['skill']}.tgz"
    archive(skill_archive, skill_files(metadata))
    base_url = config["provider"]["baseUrl"] + "/versions/" + config["version"]
    runtimes = {}
    for target in ([] if runtime_manifest else targets):
        rust_target = config["targets"][target]
        run("cargo", "build", "--locked", "--release", "-p", "ats-daemon", "--target", rust_target, cwd=ROOT)
        binary = ROOT / "target" / rust_target / "release/ats-daemon"
        runtime_files = {"ats-daemon": binary}
        if target.startswith("darwin-"):
            run("codesign", "--force", "--sign", "-", str(binary), capture_output=True)
            run("codesign", "--verify", "--strict", str(binary), capture_output=True)
            picker = binary.parent / "Recruitment Path Picker.app"
            (picker / "Contents/MacOS").mkdir(parents=True, exist_ok=True)
            shutil.copyfile(binary, picker / "Contents/MacOS/ats-daemon")
            (picker / "Contents/MacOS/ats-daemon").chmod(0o755)
            shutil.copyfile(SKILL / "local-runtime/native-picker/Info.plist", picker / "Contents/Info.plist")
            run("codesign", "--force", "--sign", "-", str(picker), capture_output=True)
            run("codesign", "--verify", "--strict", str(picker), capture_output=True)
            for file in picker.rglob("*"):
                if file.is_file(): runtime_files[file.relative_to(binary.parent).as_posix()] = file
        runtime_archive = output / f"recruitment-superpower-runtime-{config['components']['runtime']}-{target}.tgz"
        archive(runtime_archive, runtime_files)
        runtimes[target] = artifact(runtime_archive, base_url)
    runtime = reuse_runtime(config, output, targets, runtime_manifest) if runtime_manifest else {"version": config["components"]["runtime"], "sourceCommit": commit, "artifacts": runtimes}
    manifest = {
        "schemaVersion": 1, "package": config["package"], "version": config["version"],
        "sourceCommit": commit,
        "components": {
            "skill": {"version": config["components"]["skill"], "sourceCommit": commit, "artifact": artifact(skill_archive, base_url)},
            "runtime": runtime,
        },
    }
    key = os.environ.get("RECRUITMENT_SIGNING_KEY")
    if not key:
        raise ValueError("Set RECRUITMENT_SIGNING_KEY to the private release signing key.")
    public = subprocess.check_output(["openssl", "rsa", "-in", key, "-pubout"], stderr=subprocess.DEVNULL)
    if public != lifecycle().PUBLIC_KEY:
        raise ValueError("The signing key does not match the client's pinned public key.")
    payload = json.dumps(manifest, sort_keys=True, separators=(",", ":")).encode()
    signature = subprocess.check_output(["openssl", "dgst", "-sha256", "-sign", key], input=payload)
    write(output / "manifest.json", {"payload": base64.b64encode(payload).decode(),
                                    "signature": base64.b64encode(signature).decode()})
    shutil.copyfile(SKILL / "setup/scripts/manage_skill_installation.py", output / "installer.py")
    shutil.copyfile(ROOT / "packaging/install.sh", output / "install.sh")
    write(output / "state.json", {"status": "prepared", "sourceCommit": commit,
                                 "manifestSha256": digest(output / "manifest.json"), "targets": targets})
    print(json.dumps({"status": "prepared", "sourceCommit": commit, "targets": targets}))


def ssh(config, script, *args, capture=False):
    command = ["ssh", "-o", "BatchMode=yes", config["provider"]["host"], "bash", "-s", "--", *args]
    # Arguments are restricted release paths and hex digests generated by this publisher.
    if any(not re.fullmatch(r"[/A-Za-z0-9._-]+", value) for value in args):
        raise ValueError("Unsafe publisher argument.")
    return subprocess.run(command, input=script, text=True, check=True,
                          capture_output=capture)


def publish(output):
    config, _ = validate_source()
    state = read(output / "state.json")
    if state["status"] != "prepared":
        raise ValueError("Only a prepared release can be published.")
    remote = config["provider"]["directory"]
    version = config["version"]
    stage = ssh(config, 'mkdir -p "$1/versions"; mktemp -d "$1/.upload.XXXXXXXX"\n', remote, capture=True).stdout.strip()
    expected = {}
    for file in output.iterdir():
        if file.name != "state.json":
            expected[file.name] = digest(file)
            run("scp", "-q", str(file), config["provider"]["host"] + ":" + stage + "/" + file.name)
    checks = "".join(f"{value}  {name}\n" for name, value in expected.items())
    checkfile = output / "SHA256SUMS"
    checkfile.write_text(checks)
    run("scp", "-q", str(checkfile), config["provider"]["host"] + ":" + stage + "/SHA256SUMS")
    script = '''
set -eu
root=$1
stage=$2
version=$3
exec 9>"$root/.release.lock"
flock -x 9
(cd "$stage" && sha256sum -c SHA256SUMS >&2)
chmod 755 "$stage"
destination="$root/versions/$version"
if [ -e "$destination" ]; then
    cmp "$destination/manifest.json" "$stage/manifest.json"
else
    mv "$stage" "$destination"
fi
install -m 644 "$destination/install.sh" "$root/install.sh"
install -m 644 "$destination/installer.py" "$root/installer.py"
web=$(readlink -f /opt/recruitment/current)/web
if [ ! -e "$web/downloads" ]; then ln -s /opt/recruitment/downloads "$web/downloads"; fi
if [ -f "$root/stable.json" ]; then sha256sum "$root/stable.json" | cut -d' ' -f1; else echo absent; fi
'''
    prior = ssh(config, script, remote, stage, version, capture=True).stdout.strip()
    state.update(status="uploaded", priorChannelSha256=prior)
    write(output / "state.json", state)
    client = lifecycle()
    url = config["provider"]["baseUrl"] + "/versions/" + version + "/manifest.json"
    client.verified_manifest(url)
    for filename, checksum in expected.items():
        content = client.download(config["provider"]["baseUrl"] + "/versions/" + version + "/" + filename)
        if hashlib.sha256(content).hexdigest() != checksum:
            raise ValueError("Published artifact readback mismatch.")
    print(json.dumps({"status": "uploaded", "manifestUrl": url}))


def accept(output):
    config, _ = validate_source()
    state = read(output / "state.json")
    if state["status"] != "uploaded":
        raise ValueError("Accept an uploaded release before channel promotion.")
    manifest = config["provider"]["baseUrl"] + "/versions/" + config["version"] + "/manifest.json"
    # This consumer starts from HTTPS-downloaded installer code and two downloaded archives.
    with tempfile.TemporaryDirectory(prefix="recruitment-consumer-") as directory:
        root = Path(directory)
        installer = root / "installer.py"
        installer.write_bytes(lifecycle().download(config["provider"]["baseUrl"] + "/installer.py"))
        command = ["python3", str(installer), "install", "--home", str(root / "store"),
                   "--target", str(root / "skills/recruitment-superpower"), "--manifest-url", manifest]
        run(*command)
        run(*command)
        skill = root / "skills/recruitment-superpower"
        if tuple(map(int,config['components']['runtime'].split('.'))) >= (0,2,16):
            picker=skill/'local-runtime/bin/Recruitment Path Picker.app'
            assert (picker/'Contents/MacOS/ats-daemon').is_file(), 'The installed launcher cannot reach its native path picker'
            run('codesign','--verify','--strict',str(picker),capture_output=True)
        run("python3", str(skill / "semantics/search_semantics_assets.py"), "--help")
        run(str(skill / "local-runtime/bin/ats-daemon"), "--version")
        receipt = read(root / "store/current/receipt.json")
        assert receipt["sourceCommit"] == state["sourceCommit"]
        assert receipt["componentVersions"] == config["components"]
        with socket.socket() as reservation:
            reservation.bind(("127.0.0.1", 0))
            port = reservation.getsockname()[1]
        start = ["python3", str(skill / "setup/scripts/manage_skill_installation.py"), "start",
                 "--home", str(root / "store"), "--no-open", "--foreground", "--port", str(port)]
        with (root / "runtime.log").open("w") as log:
            process = subprocess.Popen(start, stdout=log, stderr=log)
            try:
                import time
                for _ in range(100):
                    if lifecycle().probe("https://recruitment.zhiyuanwangluo.online", port) == "running":
                        break
                    if process.poll() is not None:
                        raise ValueError((root / "runtime.log").read_text())
                    time.sleep(0.1)
                else:
                    raise ValueError("The packaged runtime did not become healthy.")
                run(*[arg for arg in start if arg != "--foreground"])
                assert (root / "store/runtime.json").is_file()
                run("python3", str(skill / "setup/scripts/manage_skill_installation.py"), "stop",
                    "--home", str(root / "store"))
                process.wait(timeout=10)
            finally:
                if process.poll() is None:
                    process.terminate()
                process.wait(timeout=10)
    state["status"] = "verified"
    write(output / "state.json", state)
    print(json.dumps({"status": "verified", "componentVersions": config["components"]}))


def promote(output):
    config, _ = validate_source()
    state = read(output / "state.json")
    if state["status"] != "verified":
        raise ValueError("Verify consumer installation before promotion.")
    script = '''
set -eu
root=$1
version=$2
expected=$3
exec 9>"$root/.release.lock"
flock -x 9
actual=absent
if [ -f "$root/stable.json" ]; then actual=$(sha256sum "$root/stable.json" | cut -d' ' -f1); fi
[ "$actual" = "$expected" ]
if [ -f "$root/stable.json" ]; then cp "$root/stable.json" "$root/previous-stable.json"; fi
cp "$root/versions/$version/manifest.json" "$root/.stable-next"
mv "$root/.stable-next" "$root/stable.json"
sha256sum "$root/stable.json" | cut -d' ' -f1
'''
    actual = ssh(config, script, config["provider"]["directory"], config["version"],
                 state["priorChannelSha256"], capture=True).stdout.strip()
    if actual != state["manifestSha256"]:
        raise ValueError("Promoted channel readback mismatch.")
    manifest, _ = lifecycle().verified_manifest(config["provider"]["baseUrl"] + "/stable.json")
    if manifest["sourceCommit"] != state["sourceCommit"]:
        raise ValueError("The stable channel points to a different source.")
    state["status"] = "promoted"
    write(output / "state.json", state)
    print(json.dumps({"status": "promoted", "componentVersions": config["components"]}))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("validate", "build", "publish", "accept", "promote", "status"))
    parser.add_argument("--out", type=Path, default=ROOT / "dist/recruitment-superpower" / read(ROOT / "release.json")["version"])
    parser.add_argument("--target", action="append", choices=("darwin-arm64", "darwin-x86_64"))
    parser.add_argument("--reuse-runtime-manifest", help="Verified immutable manifest for an unchanged native component")
    args = parser.parse_args()
    if args.command == "validate":
        validate_source()
        print("Skill source layout and artifact whitelist validated.")
        return
    args.out.parent.mkdir(parents=True, exist_ok=True)
    with args.out.with_suffix(".lock").open("a+") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if args.command == "build":
            build(args.out, args.target or ["darwin-arm64"], args.reuse_runtime_manifest)
        elif args.command == "status":
            print(json.dumps(read(args.out / "state.json"), indent=2))
        else:
            {"publish": publish, "accept": accept, "promote": promote}[args.command](args.out)


if __name__ == "__main__":
    main()
