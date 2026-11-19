"""Prepare/revoke a short-lived, isolated production acceptance identity."""
import argparse
import base64
import hashlib
import json
from pathlib import Path
import secrets
import re
import subprocess
import uuid

p=argparse.ArgumentParser();p.add_argument('operation',choices=['prepare','cleanup','clean-jobs']);p.add_argument('--directory',required=True);a=p.parse_args()
directory=Path(a.directory);file=directory/'bindings.json'
def remote(code):return subprocess.run(['ssh','aliyun-server-2g','python3','-'],input=code,text=True,capture_output=True,check=True).stdout.strip()
if a.operation=='prepare':
    assert not file.exists(),'Revoke the existing acceptance identity first'
    directory.mkdir(parents=True,exist_ok=True,mode=0o700)
    token=secrets.token_urlsafe(32);digest=base64.urlsafe_b64encode(hashlib.sha256(token.encode()).digest()).decode().rstrip('=')
    marker='Department acceptance '+uuid.uuid4().hex[:10]
    code="""import json,subprocess
config=json.load(open('/etc/recruitment/auth.json'))
provider=next(p for p in config['providers'] if p['allowed_emails'])
def literal(v):return "'"+v.replace("'","''")+"'"
sql="INSERT INTO auth_users(issuer,subject,email,display_name) VALUES('urn:ats:department-acceptance',"+literal(%s)+","+literal(provider['allowed_emails'][0])+",'Department acceptance') RETURNING id;"
uid=subprocess.check_output(['runuser','-u','postgres','--','psql','recruitment','-XAtq','-v','ON_ERROR_STOP=1','-c',sql],text=True).strip()
subprocess.run(['runuser','-u','postgres','--','psql','recruitment','-XAtq','-v','ON_ERROR_STOP=1'],input="INSERT INTO auth_sessions(token_hash,user_id,provider_id,expires_at) VALUES("+literal(%s)+","+literal(uid)+","+literal(provider['id'])+",now()+interval '1 hour');",text=True,check=True,capture_output=True)
print(json.dumps({'id':uid}))
"""%(repr(marker),repr(digest))
    result=json.loads(remote(code));file.write_text(json.dumps({**result,'token':token,'marker':marker,'origin':'https://recruitment.zhiyuanwangluo.online'}));file.chmod(0o600);print(json.dumps({'ready':True}))
else:
    data=json.loads(file.read_text());uid=data['id']
    assert re.fullmatch(r'[a-z0-9][a-z0-9._-]{0,47}',uid),'Invalid immutable account ID'
    code="""import subprocess
sql="DELETE FROM jobs WHERE owner_id='%s' AND title LIKE 'Department acceptance %%';"
%s
subprocess.run(['runuser','-u','postgres','--','psql','recruitment','-XAtq','-v','ON_ERROR_STOP=1'],input=sql,text=True,check=True,capture_output=True)
"""%(uid,"sql+=\"DELETE FROM auth_users WHERE id='%s' AND issuer='urn:ats:department-acceptance';\""%uid if a.operation=='cleanup' else '')
    remote(code)
    if a.operation=='cleanup':file.unlink()
    print(json.dumps({'cleaned':True}))
