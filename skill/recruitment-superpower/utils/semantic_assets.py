"""Discovery of the page metadata bundled in the installed Skill."""

import json
from pathlib import Path


def assets():
    pages = Path(__file__).resolve().parents[1] / "semantics" / "assets"
    return [json.loads(path.read_text(encoding="utf-8")) for path in sorted(pages.glob("*.json"))]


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

