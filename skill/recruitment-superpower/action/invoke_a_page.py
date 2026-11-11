"""Update or read an active ATS page and return the browser's JSON reply."""

import argparse
import fcntl
import json
import os
from pathlib import Path
import sys
import time
from uuid import uuid4

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from utils.semantic_assets import view


def invoke(asset_path, params=None):
    if params is not None and not isinstance(params, dict):
        raise ValueError("params must be a JSON object")
    fields = dict(params or {})
    if asset_path != "@current":
        asset = view(asset_path)
        if fields.pop("view", asset["default_view"]) != asset["default_view"]:
            raise ValueError("This page action supports the asset's default view")
    request_id = uuid4().hex
    action = {
        "asset_path": asset_path,
        "method": "get_state" if params is None else "apply_params",
        "params": fields,
    }
    payload = (json.dumps({"id": request_id, "action": action}, ensure_ascii=False) + "\n").encode()
    if len(payload) > 8192:
        raise ValueError("Page parameters exceed the local request size limit")
    path = os.environ.get("ATS_PAGE_BRIDGE")
    if not path:
        raise ValueError("Run this action from the ATS assistant so it can reach the current tab.")
    directory = Path(path)
    with (directory / "request").open("r+b") as request, (directory / "reply").open("rb", buffering=0) as response:
        try:
            fcntl.flock(request, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise ValueError("A page action is already in progress in this tab") from error
        try:
            request.truncate(0)
            request.write(payload)
            request.flush()
            deadline = time.monotonic() + 12
            while time.monotonic() < deadline:
                response.seek(0)
                line = response.read(65537)
                if line.endswith(b"\n") and len(line) <= 65536:
                    reply = json.loads(line)
                    if reply["id"] == request_id:
                        return reply["result"]
                time.sleep(0.06)
        finally:
            request.truncate(0)
    raise ValueError("The page did not confirm the action. Read its state before retrying.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("asset_path", nargs="?", default="@current")
    parser.add_argument("--params", type=json.loads, help="JSON object of changed fields. Omit to read the page.")
    args = parser.parse_args()
    try:
        result = invoke(args.asset_path, args.params)
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")
    print(json.dumps(result, ensure_ascii=False))
    raise SystemExit(0 if result["ok"] else 1)
