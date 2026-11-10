"""Discovery of the page metadata shipped with this ATS checkout."""

import argparse
import json
from pathlib import Path


def assets():
    features = Path(__file__).resolve().parents[4] / "frontend" / "src" / "features"
    return [json.loads(path.read_text(encoding="utf-8")) for path in sorted(features.glob("*/page-semantics.json"))]


def search(query):
    terms = query.casefold().split()
    return [
        {key: asset[key] for key in ("asset_path", "type", "name", "description")}
        for asset in assets()
        if all(term in json.dumps(asset, ensure_ascii=False).casefold() for term in terms)
    ]


def view(asset_path):
    for asset in assets():
        if asset["asset_path"] == asset_path:
            return asset
    raise ValueError(f"Unknown asset {asset_path!r}. Use search to discover available assets.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("search", "view"))
    parser.add_argument("value")
    args = parser.parse_args()
    try:
        print(json.dumps(search(args.value) if args.command == "search" else view(args.value), ensure_ascii=False))
    except ValueError as error:
        parser.exit(1, f"{error}\n")
