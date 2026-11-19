"""Read an owned fixture tab through the real daemon; credentials never leave this process."""
import json
from pathlib import Path
import sqlite3
import sys
import urllib.request
from urllib.parse import urlsplit

runtime, fixtures, tab, asset = sys.argv[1:]
home = Path(runtime).resolve()
assert str(home).startswith('/private/tmp/') or str(home).startswith('/tmp/')
settings = json.loads((home / 'settings.json').read_text())
bindings = json.loads((Path(fixtures) / 'bindings.json').read_text())
origin = settings['origin']
assert urlsplit(origin).hostname == '127.0.0.1' and bindings['origin'] == origin
assert asset in ('recruitment/talent/create', 'recruitment/jobs/list')
with sqlite3.connect('file:' + str(home / 'runtime.sqlite3') + '?mode=ro', uri=True) as db:
    token = db.execute("SELECT value FROM settings WHERE key='local_token'").fetchone()[0]
payload = {'action': {'operation': 'action.page', 'asset_path': asset, 'params': None}, 'tabId': tab, 'userId': bindings['people']['owner']['id']}
request = urllib.request.Request(f'http://127.0.0.1:{settings["port"]}/api/execute', data=json.dumps(payload).encode(), headers={'Origin': origin, 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token}, method='POST')
with urllib.request.urlopen(request, timeout=20) as response:
    print(response.read().decode())
