"""Thin binding to the registered connector. No credentials, sockets or private database paths."""
import argparse
import json
import os
from pathlib import Path
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[2]
PLATFORM = Path(os.environ.get("RECRUITMENT_SKILL_DIR", Path.home() / ".agents/skills/recruitment-superpower"))
if not (PLATFORM / "utils/runtime_client.py").is_file():
    raise SystemExit("Connect the shared Superpower runtime before using this app.")
sys.path.insert(0, str(PLATFORM))
from utils.runtime_client import request
from utils.display_to_user import encode


def active():
    # Only an installed, managed release can address the user's copied Page or local operations.
    base = ROOT.parents[2]
    if ROOT.parent != base / "skill/versions" or not (base / "active.json").is_file():
        raise ValueError("Activate the app before addressing its Page or local operations.")
    receipt = json.loads((base / "active.json").read_text())
    info = receipt["manifest"]["components"]["skill"]
    if ROOT.name != info["version"] + "-" + info["sha256"]:
        raise ValueError("This Skill version is inactive. Use the registered entry.")
    return receipt


def send(action):
    result = request(action)
    if result.get("ok") is False or not 200 <= result.get("status", 200) < 300:
        error = result.get("error") or result.get("data") or {}
        raise ValueError(error.get("message", "Connector request failed.") if isinstance(error, dict) else "Connector request failed.")
    return result.get("data", result)


def api(alias, params):
    assets = json.loads((ROOT / "app/assets.json").read_text())
    if alias not in assets:
        raise ValueError("Choose one of the declared assets: " + ", ".join(assets))
    asset = assets[alias]
    if isinstance(asset, dict):
        number = params.get("page", 1)
        if set(params) - {"page"} or type(number) is not int or not 1 <= number <= 10000:
            raise ValueError("Supply only an integer page from 1 to 10000.")
        return send({"operation": "action.sql", "sql": asset["query"] + " OFFSET " + str((number - 1) * 50)})
    return send({"operation": "action.function", "asset_path": asset, "params": params})


def local(operation, params):
    receipt = active()
    if not operation.isidentifier() or "local" not in receipt["manifest"]["components"]:
        raise ValueError("Choose one named operation from this app's local extension.")
    prefix = "local/" + receipt["publisher"] + "/" + receipt["manifest"]["name"]
    return send({"operation": "action.function", "release_id": receipt["id"],
                 "asset_path": prefix + "/" + operation, "params": params})


def page_asset():
    receipt = active()
    asset = receipt.get("assetPath")
    if not asset:
        raise ValueError("This app has no installed Page.")
    return asset, receipt["userId"]


def instances(asset, user):
    return [row["instance_id"] for row in send({"operation": "pages.list"})["instances"]
            if row["asset_path"] == asset and row["user_id"] == user]


def page(params=None, instance=None):
    asset, user = page_asset()
    if not instance and not os.environ.get("ATS_PAGE_BRIDGE"):
        matches = instances(asset, user)
        if not matches:
            raise ValueError("Open the installed app's standalone Page to access its visible state.")
        if len(matches) > 1:
            raise ValueError("Multiple copies are open, specify one connected --instance from " + ", ".join(matches))
        instance = matches[0]
    return send({"operation": "action.page", "asset_path": asset, "instance_id": instance, "params": params})


def cli():
    args = argparse.ArgumentParser(description=__doc__)
    sub = args.add_subparsers(dest="action", required=True)
    actions = [key for key in __ACTIONS__ if key != "api"]
    if "page" in actions:
        sub.add_parser("instances", help="List this app's connected standalone Pages")
    if json.loads((ROOT / "app/assets.json").read_text()):
        actions.append("api")
    for key in actions:
        cmd = sub.add_parser(key)
        if key == "page":
            cmd.add_argument("--instance")
        else:
            cmd.add_argument("name")
        cmd.add_argument("--params", type=json.loads, default={})
    parsed = args.parse_args()
    if parsed.action == "instances":
        return {"instances": instances(*page_asset())}
    if not isinstance(parsed.params, dict):
        args.error("Parameters must be a JSON object.")
    if parsed.action == "page":
        return page(parsed.params or None, parsed.instance)
    return (local if parsed.action == "local" else api)(parsed.name, parsed.params)


if __name__ == "__main__":
    try:
        print(encode(cli()))
    except (OSError, KeyError, TypeError, ValueError, RuntimeError) as error:
        sys.exit("Agent App: " + str(error))
