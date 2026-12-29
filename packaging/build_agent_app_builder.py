#!/usr/bin/env python3
"""Package only the neutral Builder through the externally installed maker."""
import argparse
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
REPO = ROOT / "skill/agent-app-builder"
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT / "packaging"))
from build_agent_app_installer import build_installer

sys.path.insert(0, str(REPO))
from utils.app_files import git_head, invoke_maker, read, require, verify_file


def instruction(origin, result):
    files = f"{origin}/api/agent-apps/builder"
    return f"""Install Agent App Builder {result["version"]} for the current user's local agent on macOS or Linux.
Use Python 3.9+ with up-to-date TLS support. Verify the workspace origin {origin} before installing anything.
Use the existing awesome-skill-maker installation. If absent, install it from
https://github.com/kwgjjeffrey/awesome-skill-maker/releases/latest
following https://github.com/kwgjjeffrey/awesome-skill-maker/blob/main/setup/install-skill-prompt.md
Do not clone a development checkout or bundle another copy of the maker.

Download the release manifest and archive into an empty temporary directory.
Verify the manifest name agent-app-builder, repository {result["repository"]}, source commit {result["sourceCommit"]},
and SHA-256 {result["sha256"]} for the {result["size"]}-byte archive before activation.
Use the current agent's registered skills directory and an external version store. Preserve unrelated installations.
Default commands for Codex follow. Adjust the maker path if registered elsewhere.

set -eu
maker="$HOME/.codex/skills/awesome-skill-maker"
if [ ! -f "$maker/setup/scripts/manage_skill_installation.py" ]; then maker="$HOME/.agents/skills/awesome-skill-maker"; fi
test -f "$maker/setup/scripts/manage_skill_installation.py"
tmp="$(mktemp -d)"
cd "$tmp"
python3 -I - <<'PY'
from pathlib import Path
from urllib.request import urlopen

for name, output, limit in (("agent-app-builder-release.json", "release.json", 65536),
                            ("{result["asset"]}", "release.tgz", {result["size"]})):
    url = "{files}/" + name
    with urlopen(url, timeout=45) as response:
        if response.url != url or response.status != 200:
            raise SystemExit("Unexpected download source")
        data = response.read(limit + 1)
    if len(data) > limit:
        raise SystemExit("Oversized Builder download")
    Path(output).write_bytes(data)
PY
python3 -I -c 'import json,hashlib,pathlib,sys; r=json.load(open("release.json")); b=pathlib.Path("release.tgz").read_bytes(); sys.exit(0 if (r["name"],r["repository"],r["sourceCommit"],r["version"],r["asset"],r["size"],r["sha256"],len(b),hashlib.sha256(b).hexdigest())==("agent-app-builder","{result["repository"]}","{result["sourceCommit"]}","{result["version"]}","{result["asset"]}",{result["size"]},"{result["sha256"]}",{result["size"]},"{result["sha256"]}") else "Unexpected Builder release")'
target="$HOME/.agents/skills/agent-app-builder"
python3 -I "$maker/setup/scripts/manage_skill_installation.py" install --archive release.tgz --manifest release.json --target "$target" --store "$HOME/.local/share/agent-app-builder"
python3 -I "$maker/setup/scripts/manage_skill_installation.py" check --target "$target"
python3 "$target/project/scripts/manage_agent_app.py" --help

If the system Python cannot establish TLS, repeat the download with a current OpenSSL-based Python or use curl -fsS --proto '=https' on the same two URLs. Keep certificate verification enabled and run the same integrity checks.

Read the registered Builder's SKILL.md. Use the workspace's existing authenticated connector.
If the connector is missing, use the signed installer and your own workspace login.
curl -fsSL --proto '=https' --proto-redir '=https' https://github.com/kwgjjeffrey/recruitment-superpower/releases/latest/download/install.sh | sh -s -- start --origin '{origin}' --port 4184 --no-open
Run python3 -I "$target/project/scripts/manage_agent_app.py" doctor to check the shared connector.
Local data and jobs require Superpower runtime 0.2.29 or later with local extension protocol 1.
Keep scheduled jobs off. Never replace unknown local files or install a per-app service.
"""


def build(dest, origin):
    parsed = urlsplit(origin)
    require(parsed.scheme == "https" and parsed.hostname and origin == "https://" + parsed.hostname
            and all(c.isalnum() or c in ".-" for c in parsed.hostname), "Use a trusted HTTPS workspace origin.")
    commit = git_head(ROOT)
    config = read(REPO / "skill-project.json")
    result = invoke_maker("release/scripts/build_skill_artifact.py", "--repo", REPO)
    require(result["name"] == "agent-app-builder" and result["version"] == config["version"]
            and result["sourceCommit"] == commit, "Builder release mismatch.")
    source = REPO / "dist"
    verify_file(source / result["asset"], result)
    verify_file(source / "bootstrap_skill_installation.py", result["bootstrap"])
    tracked = set(subprocess.check_output(["git", "ls-files", "-z"], cwd=REPO).decode().split("\0"))
    with tarfile.open(source / result["asset"], "r:gz") as archive:
        for member in archive:
            require(member.isfile() and member.name.startswith("package/") and member.name[8:] in tracked,
                    "Unexpected Builder file " + member.name)
    dest.mkdir(parents=True, exist_ok=True)
    names = [result["asset"], "agent-app-builder-release.json", "bootstrap_skill_installation.py"]
    require(not any(file.name not in (*names, "install.txt", "install.py") for file in dest.iterdir()), "Choose a dedicated output directory.")
    for name in names:
        shutil.copyfile(source / name, dest / name)
    (dest / "install.txt").write_text(instruction(origin, result), encoding="utf-8")
    build_installer(dest, origin)
    print(json.dumps({"commit": commit, "version": result["version"], "sha256": result["sha256"]}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--origin", default="https://recruitment.zhiyuanwangluo.online")
    args = parser.parse_args()
    build(args.output, args.origin.rstrip("/"))
