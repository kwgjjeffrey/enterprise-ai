"""Delegate the managed Skill lifecycle to the installed awesome-skill-maker."""
import os
from pathlib import Path
import subprocess
import sys

MAKER = "https://github.com/kwgjjeffrey/awesome-skill-maker/releases/latest"


def maker():
    paths = [Path.home() / root / "skills/awesome-skill-maker" for root in (".codex", ".agents")]
    if os.environ.get("AWESOME_SKILL_MAKER_DIR"):
        paths.insert(0, Path(os.environ["AWESOME_SKILL_MAKER_DIR"]).expanduser())
    for root in paths:
        if (root / "setup/scripts/manage_skill_installation.py").is_file():
            return root
    raise SystemExit("Install the official awesome-skill-maker release first: " + MAKER)


if __name__ == "__main__":
    sys.exit(subprocess.call([sys.executable, "-I", "-B", str(maker() / "setup/scripts/manage_skill_installation.py"), *sys.argv[1:]]))
