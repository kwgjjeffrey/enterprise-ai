"""Search the page semantics bundled in this installed Skill."""
import argparse
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from utils.semantic_assets import search

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("query", nargs="?", default="")
args = parser.parse_args()
print(json.dumps(search(args.query), ensure_ascii=False))
