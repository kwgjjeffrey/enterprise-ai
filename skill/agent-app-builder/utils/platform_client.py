"""One authenticated adapter for the existing workspace and Page toolchain."""
import json
import os
from pathlib import Path
import subprocess
import sys
from urllib.parse import urlsplit

from utils.app_files import require

PLATFORM = Path(os.environ.get("RECRUITMENT_SKILL_DIR", Path.home() / ".agents/skills/recruitment-superpower")).expanduser()
PYTHON = os.environ.get("RECRUITMENT_PYTHON", sys.executable)
PAGE = PLATFORM / "builder/page/build_page.py"
MAKER_URL = "https://github.com/kwgjjeffrey/awesome-skill-maker/releases/latest"


def origin():
    root = Path(os.environ.get("RECRUITMENT_HOME", Path.home() / ".local/share/recruitment-superpower")).expanduser()
    settings = root / "settings.json"
    default = os.environ.get("ATS_WEB_ORIGIN", "https://recruitment.zhiyuanwangluo.online")
    value = (json.loads(settings.read_text()).get("origin") if settings.is_file() else None) or default
    url = urlsplit(value)
    require((url.scheme == "https" or (url.scheme == "http" and url.hostname in ("localhost", "127.0.0.1")))
            and url.hostname and not url.username and not url.password and not url.path.rstrip("/")
            and not url.query and not url.fragment, "Invalid workspace origin.")
    return value.rstrip("/")


def page(*args):
    require(PAGE.is_file(), "Install the workspace connector from the Agent connection panel first.")
    subprocess.run([PYTHON, "-B", str(PAGE), *map(str, args)], check=True, stdout=sys.stderr,
                   env={k:v for k,v in os.environ.items() if k != "PYTHONPATH"})


def running_host():
    """Use the connector's loopback identity check without starting or replacing a service."""
    if not (PLATFORM / "utils/runtime_client.py").is_file():
        return None
    script = ("import json,sys;sys.path.insert(0,sys.argv[1]);"
              "from utils.runtime_client import _probe,_settings;"
              "print(json.dumps(_probe(_settings())))")
    result = subprocess.run([PYTHON, "-I", "-B", "-c", script, str(PLATFORM)],
                            text=True, capture_output=True, timeout=8)
    if result.returncode:
        return None
    host = json.loads(result.stdout)
    if host and host.get("origin") == origin():
        return {k:host.get(k) for k in ("runtimeVersion", "skillVersion", "localExtensions")}
    return None


def request(action):
    require((PLATFORM / "utils/runtime_client.py").is_file(), "Connect your workspace using the Agent connection panel first.")
    # Keep connector dependencies in their own interpreter. No key, local
    # database, access token or ticket is passed in argv or logged on failure.
    script = ("import json,sys;sys.path.insert(0,sys.argv[1]);"
              "from utils.runtime_client import request;"
              "print(json.dumps(request(json.load(sys.stdin))))")
    response = subprocess.run([PYTHON, "-I", "-B", "-c", script, str(PLATFORM)], text=True,
                              input=json.dumps(action), stdout=subprocess.PIPE, check=True)
    result = json.loads(response.stdout)
    if result.get("ok") is False or not 200 <= result.get("status", 200) < 300:
        error = result.get("data") or result.get("error") or {}
        reason = error.get("message") if isinstance(error, dict) else None
        raise RuntimeError(action["operation"] + " failed. " + (reason or "Check the authenticated workspace connection."))
    return result


def call(operation, body=None):
    return request({"operation": "action.function", "asset_path": "recruitment/api/agent-apps/" + operation,
                    "params": body or {}})["data"]
