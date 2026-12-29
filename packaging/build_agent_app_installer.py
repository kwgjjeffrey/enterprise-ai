"""Bundle just the trusted installer modules, independently of the Builder CLI."""
import argparse
import base64
from io import BytesIO
import json
from pathlib import Path
from urllib.parse import urlsplit
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
MODULES = (
    "setup/__init__.py", "setup/install_agent_app.py", "setup/manage_app_service.py", "setup/resolve_skill_installer.py",
    "setup/scripts/__init__.py", "setup/scripts/manage_skill_installation.py",
    "utils/__init__.py", "utils/app_files.py", "utils/extension.py", "utils/platform_client.py",
)


def build_installer(dest, origin):
    url = urlsplit(origin)
    if not (url.hostname and (url.scheme == "https" or
            (url.scheme == "http" and url.hostname in ("127.0.0.1", "localhost")))
            and url.netloc == url.hostname + (f":{url.port}" if url.port else "")
            and origin == f"{url.scheme}://{url.netloc}"
            and all(c.isalnum() or c in ".-" for c in url.hostname)):
        raise ValueError("Use the workspace HTTPS origin or loopback.")
    buffer = BytesIO()
    with ZipFile(buffer, "w") as archive:
        sources = {file: ROOT / "skill/agent-app-builder" / file for file in MODULES}
        # Only the platform's signed-channel bootstrap. No host binary, app
        # payload, Builder commands or third-party release is bundled here.
        sources["connector.py"] = ROOT / "skill/recruitment-superpower/setup/scripts/manage_skill_installation.py"
        for file, source in sources.items():
            body = source.read_bytes()
            compile(body, file, "exec")
            archive.writestr(ZipInfo(file), body, compress_type=ZIP_DEFLATED)
    template = Path(__file__).with_name("agent_app_install.py").read_text(encoding="utf-8")
    body = template.replace('"__WORKSPACE_ORIGIN__"', json.dumps(origin)).replace(
        "__INSTALL_LIBRARY__", base64.b64encode(buffer.getvalue()).decode())
    compile(body, "install.py", "exec")
    dest.mkdir(parents=True, exist_ok=True)
    (dest / "install.py").write_text(body, encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--origin", required=True)
    args = parser.parse_args()
    build_installer(args.output, args.origin)
