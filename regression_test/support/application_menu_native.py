"""Invoke through the installed native client, scoped to the acceptance browser's real tab."""
import json,os,sys,tempfile,uuid
from pathlib import Path
v=json.load(sys.stdin)
context={'tab_id':str(uuid.UUID(v['tabId'])),'user_id':str(uuid.UUID(v['userId']))}
with tempfile.TemporaryDirectory(prefix='ats-menu-native-context-') as directory:
 Path(directory,'context.json').write_text(json.dumps(context));os.environ['ATS_PAGE_BRIDGE']=directory
 sys.path.insert(0,str(Path.home()/'.agents/skills/recruitment-superpower'))
 from utils.runtime_client import request
 result=request(v['action'])
 print(json.dumps(result));raise SystemExit(1 if result.get('ok') is False else 0)
