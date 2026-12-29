"""Measure text without sending it to a remote server."""
import json
import sys

text = sys.stdin.read()
print(json.dumps({"characters": len(text), "words": len(text.split())}))
