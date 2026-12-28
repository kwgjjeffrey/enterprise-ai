# /// script
# requires-python = ">=3.9"
# dependencies = []
# ///
"""Install one pinned Agent App using the recipient's workspace connection."""
import os
import sys

if __name__ == "__main__" and not sys.flags.isolated:
    os.execv(sys.executable, [sys.executable, "-I", __file__, *sys.argv[1:]])

import base64
from pathlib import Path
import re
import subprocess
import tempfile
from types import SimpleNamespace

# The release build supplies only the platform installation library. Neither
# an application nor the authoring CLI can supply any of this script.
ORIGIN = "__WORKSPACE_ORIGIN__"
LIBRARY = b"__INSTALL_LIBRARY__"


def install(reference):
    from setup.install_agent_app import inspect, install as activate
    from utils.app_files import require

    name, _, pin = reference.partition("#")
    require(re.fullmatch(r"[a-z0-9][a-z0-9._-]{0,47}/[a-z0-9_-]{1,64}@[a-z0-9._-]{1,64}", name)
            and re.fullmatch(r"[a-zA-Z0-9_-]{86}", pin), "Invalid invitation. Copy the complete command.")
    raw = base64.urlsafe_b64decode(pin + "==")
    require(base64.urlsafe_b64encode(raw).decode().rstrip("=") == pin, "Invalid installation ticket.")
    args = SimpleNamespace(origin=ORIGIN, code=raw[:32].hex(), digest=raw[32:].hex())
    ticket, release = inspect(args)
    app = release["manifest"]
    version = app["version"]
    if not app.get("sourceCommit") and "page" in app["components"]:
        version = app["components"]["page"]["version"]
    require(name == f'{release["publisher"]}/{app["name"]}@{version}',
            "The publisher, application or version does not match this invitation.")
    result = activate(release, ticket=ticket)
    print(f'Installed {name} ({", ".join(result["components"])})')
    print(result["url"])


def main():
    if sys.version_info < (3, 9) or not sys.flags.isolated:
        raise SystemExit("Use Python 3.9 or newer with -I.")
    if len(sys.argv) != 2:
        raise SystemExit("Use the installation command from Share.")
    try:
        with tempfile.TemporaryDirectory(prefix="agent-app-") as temp:
            library = Path(temp) / "installer.zip"
            library.write_bytes(base64.b64decode(LIBRARY, validate=True))
            sys.path.insert(0, str(library))
            install(sys.argv[1])
    except (KeyError, TypeError, OSError, subprocess.SubprocessError):
        raise SystemExit(f"Installation failed. Check your connection to {ORIGIN} and local Skill permissions.") from None
    except (ValueError, RuntimeError) as error:
        raise SystemExit(str(error)) from None


if __name__ == "__main__":
    main()
