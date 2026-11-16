"""Production read-only invocation using the registered Skill and managed user daemon."""
import json,os,sys,sqlite3,urllib.request
from pathlib import Path
sys.path.insert(0,str(Path.home()/'.agents/skills/recruitment-superpower'))
from utils.runtime_client import request
action=json.load(sys.stdin);tab=action.pop('_tab_id',None)
if tab:
    home=Path.home()/'.local/share/recruitment-superpower';info=json.loads((home/'runtime.json').read_text())
    with sqlite3.connect(home/'runtime.sqlite3') as db:key=db.execute("SELECT value FROM settings WHERE key='local_token'").fetchone()[0]
    call=urllib.request.Request(f'http://127.0.0.1:{info["port"]}/api/execute',data=json.dumps({'action':action,'tabId':tab}).encode(),headers={'Origin':info['origin'],'Content-Type':'application/json','Authorization':'Bearer '+key})
    with urllib.request.urlopen(call,timeout=30) as reply:result=json.load(reply)
else:result=request(action)
print(json.dumps(result));raise SystemExit(1 if result.get('ok') is False else 0)
