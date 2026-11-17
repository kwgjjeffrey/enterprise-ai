"""Use the installed Skill and an explicit case-owned report instance."""
import json,os,sys
from pathlib import Path
os.environ['RECRUITMENT_HOME']='/tmp/ats-funnel-daemon'
sys.path.insert(0,str(Path.home()/'.agents/skills/recruitment-superpower'))
from utils.runtime_client import request
result=request(json.load(sys.stdin))
print(json.dumps(result));raise SystemExit(1 if result.get('ok') is False else 0)
