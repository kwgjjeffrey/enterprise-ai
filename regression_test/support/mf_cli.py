"""Exercise the installed Skill client and an actual connected tab's daemon RPC."""
import json,os,sys,sqlite3,urllib.request
from pathlib import Path
os.environ['RECRUITMENT_HOME']='/tmp/ats-mf-daemon'
sys.path.insert(0,str(Path.home()/'.agents/skills/recruitment-superpower'))
from utils.runtime_client import request
action=json.load(sys.stdin);tab=action.pop('_tab_id',None)
if action.get('operation')=='builder.verify':
    sys.path.insert(0,str(Path(__file__).resolve().parents[2]/'skill/recruitment-superpower/builder/page'))
    from build_page import verify
    verify(Path(action.get('project_directory','/tmp/ats-mf-formal-project')),action['instance_id'],params=action.get('params'))
    raise SystemExit(0)
if tab:
    home=Path(os.environ['RECRUITMENT_HOME']);info=json.loads((home/'runtime.json').read_text())
    with sqlite3.connect(home/'runtime.sqlite3') as db:key=db.execute("SELECT value FROM settings WHERE key='local_token'").fetchone()[0]
    call=urllib.request.Request(f'http://127.0.0.1:{info["port"]}/api/execute',data=json.dumps({'action':action,'tabId':tab}).encode(),headers={'Origin':info['origin'],'Content-Type':'application/json','Authorization':'Bearer '+key})
    with urllib.request.urlopen(call,timeout=30) as reply:result=json.load(reply)
else:result=request(action)
print(json.dumps(result));raise SystemExit(1 if result.get('ok') is False else 0)
