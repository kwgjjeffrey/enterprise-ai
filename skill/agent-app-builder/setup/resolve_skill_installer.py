"""Resolve an upstream installer for this process without registering a developer Skill."""
from contextlib import contextmanager
from functools import lru_cache
from http.client import HTTPException
from io import BytesIO
from pathlib import Path
import tarfile
import tempfile
from urllib.request import urlopen

from setup.scripts.manage_skill_installation import maker
from utils.app_files import require, sha
from utils.platform_client import origin

# Upstream release tag v0.1.2, commit d5c3c9cb39476786446ca7c164e2f442b49f1569.
# The archive is independent of app authors, invitation data and Builder versions.
ASSET = "v0.1.2/awesome-skill-maker-0.1.2.tgz"
SIZE = 17306
DIGEST = "2ecf85f16095cf9ee22e41afb1ed732de88d65931837d5a89da9aef82eb88a31"
INSTALL = "setup/scripts/manage_skill_installation.py"


@lru_cache(maxsize=1)
def _archive(workspace):
    # One verified download serves both staged validation and activation.
    for base in (workspace + "/downloads/awesome-skill-maker/",
                 "https://github.com/kwgjjeffrey/awesome-skill-maker/releases/download/"):
        try:
            with urlopen(base + ASSET, timeout=12) as response:
                require(response.url == base + ASSET or response.url.startswith("https://"),
                        "Unexpected Skill installer download source.")
                data = response.read(SIZE + 1)
        except (OSError, HTTPException):
            continue
        require(len(data) == SIZE and sha(data) == DIGEST,
                "Skill installer checksum mismatch. No downloaded code was run.")
        return data
    raise ValueError("Could not download the Skill installer. Check your connection and retry the same command.")


@contextmanager
def installation_tool():
    existing = maker(required=False)
    if existing:
        yield existing
        return
    # Only materialize the two installer files from the pinned public release.
    # Never execute the bootstrap, setup scripts or dependencies of a shared app.
    data = _archive(origin())
    with tempfile.TemporaryDirectory(prefix="agent-app-tool-") as directory:
        root = Path(directory)
        with tarfile.open(fileobj=BytesIO(data), mode="r:gz") as archive:
            for name in (INSTALL, "utils/skill_project_toolkit.py"):
                member = archive.getmember("package/" + name)
                require(member.isfile(), "Invalid Skill installer release.")
                dest = root / name
                dest.parent.mkdir(parents=True, exist_ok=True)
                with archive.extractfile(member) as source:
                    dest.write_bytes(source.read())
        yield root
