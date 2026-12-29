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
from zipfile import ZipFile

# The release build supplies only the platform installation library. Neither
# an application nor the authoring CLI can supply any of this script.
ORIGIN = "__WORKSPACE_ORIGIN__"
LIBRARY = b"__INSTALL_LIBRARY__"


def ensure_connector(library):
    from setup.install_agent_app import check_registration
    from utils.app_files import require
    from utils.platform_client import PLATFORM, origin

    require(ORIGIN == origin(), "Switch to the sharing workspace before using this instruction.")
    if (PLATFORM / "utils/runtime_client.py").is_file():
        return
    # Only bootstrap a new profile. Never repair or overwrite an existing
    # registration, change an account's workspace, or start an app daemon.
    home = Path(os.environ.get("RECRUITMENT_HOME", Path.home() / ".local/share/recruitment-superpower"))
    require(not PLATFORM.exists() and not PLATFORM.is_symlink() and not (home / "settings.json").exists()
            and not (home / "current").is_symlink() and not (home / "current").exists(),
            "Reconnect the existing Superpower installation in the Agent connection panel, then retry.")
    require(sys.platform == "darwin" and ORIGIN.startswith("https://") and not os.environ.get("ATS_PAGE_BRIDGE"),
            "Run this command on a Mac with the shared Superpower connector.")
    check_registration(PLATFORM.parent)
    print("Preparing the shared Superpower connector. Sign in to your workspace if prompted.", flush=True)
    installer = library.parent / "connector.py"
    with ZipFile(library) as package:
        installer.write_bytes(package.read("connector.py"))
    subprocess.run([sys.executable, "-I", "-B", str(installer), "install", "--origin", ORIGIN,
                    "--port", os.environ.get("ATS_DAEMON_PORT", "4184"), "--target", str(PLATFORM)],
                   check=True)
    require((PLATFORM / "utils/runtime_client.py").is_file(), "The Superpower connector is unavailable.")


def install(reference, library):
    from setup.install_agent_app import inspect, install as activate
    from utils.app_files import require

    name, _, pin = reference.partition("#")
    require(re.fullmatch(r"[a-z0-9][a-z0-9._-]{0,47}/[a-z0-9_-]{1,64}@[a-z0-9._-]{1,64}", name)
            and re.fullmatch(r"[a-zA-Z0-9_-]{86}", pin), "Invalid invitation. Copy the complete command.")
    raw = base64.urlsafe_b64decode(pin + "==")
    require(base64.urlsafe_b64encode(raw).decode().rstrip("=") == pin, "Invalid installation ticket.")
    args = SimpleNamespace(origin=ORIGIN, code=raw[:32].hex(), digest=raw[32:].hex())
    ensure_connector(library)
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
    os.umask(0o077)
    os.environ.setdefault("ATS_WEB_ORIGIN", ORIGIN)
    try:
        with tempfile.TemporaryDirectory(prefix="agent-app-") as temp:
            library = Path(temp) / "installer.zip"
            library.write_bytes(base64.b64decode(LIBRARY, validate=True))
            sys.path.insert(0, str(library))
            install(sys.argv[1], library)
    except PermissionError:
        raise SystemExit("Allow the installer to write the local Agent Apps and Skills directories, then retry the same command.") from None
    except (KeyError, TypeError, OSError, subprocess.SubprocessError):
        raise SystemExit(f"Installation failed. Check your connection to {ORIGIN} and local Skill permissions.") from None
    except (ValueError, RuntimeError) as error:
        raise SystemExit(str(error)) from None


if __name__ == "__main__":
    main()
