#!/usr/bin/env python3
"""Build, distribute and run an Agent App."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import tarfile

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from project.create_agent_app import create
from project import bindings
from release.build_agent_app import build, check, publish
from setup.install_agent_app import inspect, install, local, register, validate
from utils import extension
from utils.app_files import ENTRY, read, require
from utils.platform_client import MAKER_URL, PAGE, call, origin, request, running_host
from setup.scripts.manage_skill_installation import maker


def doctor():
    host = running_host()
    result = {"builder": read(ENTRY / "skill-project.json")["version"], "origin": origin(),
              "pageCompiler": PAGE.is_file(), "runningHost": host}
    try:
        result["awesomeSkillMaker"] = str(maker())
    except SystemExit:
        result["installMaker"] = MAKER_URL
    try:
        extension.engine()
        result["localBuild"] = True
    except (ValueError, OSError, subprocess.CalledProcessError) as error:
        result.update(localBuild=False, upgrade=str(error))
    result["localReady"] = result["localBuild"] and bool(host and host.get("localExtensions") == extension.PROTOCOL)
    if not host:
        result["connect"] = "Start the shared Superpower connector for this workspace."
    elif result["localBuild"] and not result["localReady"]:
        result["connect"] = "Restart the shared Superpower connector to load the installed version."
    return result


def cli():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="action", required=True)
    new = sub.add_parser("new", help="Create an app source tree")
    new.add_argument("directory", type=Path)
    new.add_argument("--name", required=True)
    new.add_argument("--title")
    new.add_argument("--components", default="page", help="Any combination of page,skill,local (daemon is an alias for local)")
    new.add_argument("--asset", action="append", help="Bind a semantic function or table as alias=asset/path. Repeat to combine assets.")
    new.add_argument("--columns", action="append", help="Select fields for a table as alias=id,title. List the stable sort key first.")
    sub.add_parser("doctor", help="Check the Builder, external maker and shared host without changing them")
    search = sub.add_parser("assets", help="Discover semantic assets")
    search.add_argument("query")
    search.add_argument("--type", choices=("function","table","view","page","column"))
    sub.add_parser("view", help="Inspect a semantic asset").add_argument("asset")
    sub.add_parser("sync", help="Check hosted assets and regenerate bindings").add_argument("directory", type=Path)
    new.add_argument("--repository", help="Skill project in owner/repository form")
    new.add_argument("--fork", help="An existing Page asset you control")
    for op in ("build", "check", "publish", "activate"):
        p = sub.add_parser(op)
        p.add_argument("directory", type=Path, default=Path.cwd(), nargs="?")
        if op == "publish":
            p.add_argument("--install", action="store_true", help="Also activate the release on this machine")
    sub.add_parser("list")
    for op in ("share", "revoke"):
        sub.add_parser(op).add_argument("release_id")
    for op in ("inspect", "install"):
        p = sub.add_parser(op)
        p.add_argument("code")
        p.add_argument("--digest", required=True)
        p.add_argument("--origin", required=True)
    for op in ("status", "start", "stop", "measure", "rollback", "call", "run-job"):
        p = sub.add_parser(op)
        p.add_argument("app", help="Exact release ID or unambiguous app name")
        if op == "call":
            p.add_argument("operation")
            p.add_argument("--params", type=json.loads, default={})
        if op == "run-job":
            p.add_argument("job")
        if op == "measure":
            p.add_argument("text")
    args = parser.parse_args()
    op = args.action
    if op == "doctor":
        return doctor()
    if op == "assets":
        return request({"operation": "semantics.search", "query": args.query, "kind": args.type})
    if op == "view":
        return request({"operation": "semantics.view", "asset_path": args.asset, "show": "full"})
    if op == "sync":
        root = args.directory.resolve()
        config = read(root / "agent-app.json")
        return {"bindings": list(bindings.sync(root, config))}
    if op == "new":
        return create(args)
    if op in ("build", "check"):
        return (build if op == "build" else check)(args.directory.resolve())
    if op in ("publish", "activate"):
        root = args.directory.resolve()
        if op == "publish":
            saved, artifact = publish(root)
        else:
            saved = read(root / ".agent-app/publication.json")
            validate(saved)
            require(saved["publisher"] == saved["userId"], "Use an owner's publication record.")
            artifact = root / ".agent-app/releases" / saved["manifest"]["version"]
        register(saved, artifact, root)
        if op == "activate" or args.install:
            return install(saved, source=artifact)
        return {k:saved[k] for k in ("id", "digest", "url", "componentVersions") if k in saved}
    if op == "list":
        return call("list")
    if op in ("share", "revoke"):
        result = call(op, {"releaseId": args.release_id})
        return {"instruction": result["instruction"]} if op == "share" else result
    if op in ("inspect", "install"):
        ticket, release = inspect(args)
        return release if op == "inspect" else install(release, ticket=ticket)
    return local(args)


if __name__ == "__main__":
    os.umask(0o077)
    try:
        print(json.dumps(cli(), ensure_ascii=False, indent=2))
    except (ValueError, KeyError, TypeError, RuntimeError, OSError, tarfile.TarError, subprocess.SubprocessError) as exc:
        print("Agent App Builder: " + str(exc), file=sys.stderr)
        sys.exit(1)
