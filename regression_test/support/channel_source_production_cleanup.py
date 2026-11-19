"""Remove only the marked production acceptance records; never touches configuration."""
import json,re,shlex,subprocess,sys,uuid
from pathlib import Path
v=json.loads(Path(sys.argv[1]).read_text());assert re.fullmatch(r'Channel acceptance [0-9a-f]{12}',v['marker'])
for k in ['jobs','talents','applications']:
 for id in v[k]:uuid.UUID(id)
assert re.fullmatch(r'[a-z0-9][a-z0-9._-]{0,47}',v['actorId'])
remote=r'''import json,re,subprocess,sys,uuid
v=json.load(sys.stdin);marker=v['marker'];assert re.fullmatch(r'Channel acceptance [0-9a-f]{12}',marker)
def ids(key):return ','.join("'"+str(uuid.UUID(x))+"'::uuid" for x in v[key]) or 'NULL'
actor=v['actorId'];assert re.fullmatch(r'[a-z0-9][a-z0-9._-]{0,47}',actor)
def sql(q):return subprocess.check_output(['runuser','-u','postgres','--','psql','recruitment','-XAtq','-v','ON_ERROR_STOP=1'],input=q.encode()).decode().strip()
assert int(sql("SELECT count(*) FROM jobs WHERE id IN("+ids('jobs')+") AND owner_id='"+actor+"' AND title LIKE '"+marker+" Job %'"))==len(v['jobs'])
assert int(sql("SELECT count(*) FROM talents WHERE id IN("+ids('talents')+") AND name='"+marker+"'"))==len(v['talents'])
assert int(sql("SELECT count(*) FROM applications WHERE job_id IN("+ids('jobs')+") AND id NOT IN("+ids('applications')+")"))==0
sql("BEGIN; DELETE FROM applications WHERE id IN("+ids('applications')+") AND job_id IN("+ids('jobs')+"); DELETE FROM jobs WHERE id IN("+ids('jobs')+");DELETE FROM talents WHERE id IN("+ids('talents')+");COMMIT;")
print(json.dumps({'removed':True,'applications':len(v['applications']),'jobs':len(v['jobs']),'talents':len(v['talents'])}))
'''
subprocess.run(['ssh','-o','BatchMode=yes','aliyun-server-2g','python3 -c '+shlex.quote(remote)],input=json.dumps(v),text=True,check=True)
