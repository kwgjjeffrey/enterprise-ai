"""Paths shared by the local release, setup and project commands."""
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import subprocess
import sys
import tempfile

ENTRY = Path(__file__).absolute().parents[1]
HOME = Path(os.environ.get("AGENT_APPS_HOME", Path.home() / ".local/share/agent-apps")).expanduser().absolute()
TARGETS = Path(os.environ.get("AGENT_SKILLS_DIR", Path.home() / ".agents/skills")).expanduser().absolute()
NAME = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*\Z")
VERSION = re.compile(r"(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\Z")
SHA = re.compile(r"[a-f0-9]{64}\Z")
COMPONENTS = ("page", "skill", "local")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def platform_name():
    arch = {"aarch64": "arm64", "amd64": "x86_64"}.get(platform.machine().lower(), platform.machine().lower())
    return platform.system().lower() + "-" + arch


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    with tempfile.NamedTemporaryFile(dir=path.parent, mode="w", encoding="utf-8", delete=False) as temp:
        temp.write(json.dumps(data, ensure_ascii=False, indent=2) + "\n")
        temp.flush()
        os.fsync(temp.fileno())
    os.replace(temp.name, path)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def file_hash(path):
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def app_key(origin, actor, publisher, name):
    return sha("\0".join([origin, actor, publisher, name]).encode())[:24]


def command(argv, cwd=None):
    result = subprocess.run([str(x) for x in argv], cwd=cwd, text=True, stdout=subprocess.PIPE, check=True)
    return result.stdout.strip()


def invoke_maker(script, *args, root=None):
    # Resolve at execution time so upgrades of the upstream project are shared.
    from setup.scripts.manage_skill_installation import maker
    try:
        out = command([sys.executable, "-I", "-B", (root or maker()) / script, *args])
    except subprocess.CalledProcessError as exc:
        try:
            errors = json.loads(exc.stdout or "{}").get("errors")
        except ValueError:
            errors = None
        if errors:
            raise ValueError("Skill validation: " + "; ".join(map(str, errors))[:1200]) from None
        raise
    return json.loads(out)


def git_head(directory):
    clean = command(["git", "status", "--porcelain", "--untracked-files=all", "--", "."], directory)
    require(not clean, "Commit the Agent App source before packaging. Uncommitted inputs: " + clean[:400])
    return command(["git", "rev-parse", "HEAD"], directory)


def verify_file(path, part):
    require(path.is_file() and not path.is_symlink() and path.stat().st_size == part["size"]
            and file_hash(path) == part["sha256"], "Artifact checksum mismatch for " + path.name)
