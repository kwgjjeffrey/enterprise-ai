"""Read one page asset bundled in this installed Skill."""
import argparse
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from utils.semantic_assets import view

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("asset_path")
args = parser.parse_args()
try:
    print(json.dumps(view(args.asset_path), ensure_ascii=False))
except ValueError as error:
    parser.exit(1, f"{error}\n")
