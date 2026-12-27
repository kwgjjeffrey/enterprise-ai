"""Use the trusted external installer. Never import the archive being installed."""
import os
from pathlib import Path
import sys

paths = [Path.home() / root / "skills/awesome-skill-maker" for root in (".codex", ".agents")]
if os.environ.get("AWESOME_SKILL_MAKER_DIR"):
    paths.insert(0, Path(os.environ["AWESOME_SKILL_MAKER_DIR"]).expanduser())
for root in paths:
    installer = root / "setup/scripts/manage_skill_installation.py"
    if installer.is_file():
        os.execv(sys.executable, [sys.executable, "-I", "-B", str(installer), "install", *sys.argv[1:]])
raise SystemExit("Install awesome-skill-maker from https://github.com/kwgjjeffrey/awesome-skill-maker/releases/latest")
