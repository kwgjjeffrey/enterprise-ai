"""Owned service restart, pending registration and delegated credential boundaries."""
import argparse, base64, hashlib, json, os, secrets, signal, subprocess, time, urllib.error, urllib.request, uuid
from pathlib import Path
import fixture as f

parser=argparse.ArgumentParser()
for name in ['database-url','semantics-database-url','semantics-origin','api-origin','fixture-directory']:
    parser.add_argument('--'+name,required=True)
args=parser.parse_args()
f.DB=args.database_url;f.ORIGIN=args.api_origin;f.PRIVATE=Path(args.fixture_directory);f.BINDINGS=f.PRIVATE/'bindings.json'
assert args.semantics_database_url.rsplit('/',1)[-1].startswith('ats_domain_')
root=Path(__file__).resolve().parents[2];receipt_file=f.PRIVATE/'processes.json'
created=[];stopped=False;failure=None;extra_session=None

def b64(value):return base64.urlsafe_b64encode(value).decode().rstrip('=')
def token(assets,role='owner',session=None):
    person=f.bindings()['people'][role];now=int(time.time())
    claims={'sub':person['id'],'iss':f.ORIGIN,'aud':[f.ORIGIN,args.semantics_origin],'iat':now,'exp':now+120,
        'sid':'browser:'+b64(hashlib.sha256((session or person['session']).encode()).digest()),'scope':'assets:read assets:invoke recruitment:api','assets':assets}
    payload=b64(b'{"alg":"RS256","typ":"JWT"}')+'.'+b64(json.dumps(claims).encode())
    signature=subprocess.run(['openssl','dgst','-sha256','-sign',str(f.PRIVATE/'agent-private.pem')],input=payload.encode(),capture_output=True,check=True).stdout
    return payload+'.'+b64(signature)

def api(path,body=None,bearer=None,expected=200,origin=None):
    headers={'Content-Type':'application/json','Origin':f.ORIGIN}
    if bearer:headers['Authorization']='Bearer '+bearer
    else:headers['Cookie']='ats-session='+f.bindings()['people']['owner']['session']
    req=urllib.request.Request((origin or f.ORIGIN)+path,data=None if body is None else json.dumps(body).encode(),headers=headers)
    try:
        with urllib.request.urlopen(req,timeout=15) as response:status,raw=response.status,response.read()
    except urllib.error.HTTPError as error:status,raw=error.code,error.read()
    if status!=expected:raise AssertionError(f'{path}: expected {expected}, got {status}: '+raw.decode()[:200])
    return json.loads(raw) if raw else None

def restart():
    global stopped
    env={**os.environ,'SEMANTICS_CONFIG':str(f.PRIVATE/'semantics.json'),'SEMANTICS_DATABASE_URL':args.semantics_database_url}
    with (f.PRIVATE/'semantics.log').open('a') as log:
        process=subprocess.Popen([str(root/'target/debug/semantics-service')],cwd=root,env=env,stdout=log,stderr=log,start_new_session=True)
    receipt=json.loads(receipt_file.read_text());receipt['semantics']=process.pid;receipt_file.write_text(json.dumps(receipt));stopped=False
    for _ in range(100):
        try:
            with urllib.request.urlopen(args.semantics_origin+'/health',timeout=1) as response:
                if response.status==200:return
        except OSError:pass
        if process.poll() is not None:raise AssertionError('Owned Semantics restart failed')
        time.sleep(.1)
    raise AssertionError('Owned Semantics restart timed out')

def sem_sql(statement):
    return subprocess.run(['psql',args.semantics_database_url,'-XAtq','-v','ON_ERROR_STOP=1'],input=statement,text=True,capture_output=True,check=True).stdout.strip()

try:
    owner=f.bindings()['people']['owner']['id'];slug='recovery_probe_'+uuid.uuid4().hex[:8]
    body={'name':slug,'columns':[{'name':'value','type':'integer'}],'rows':[{'value':7}]}
    receipt=json.loads(receipt_file.read_text());pid=receipt['semantics']
    command=subprocess.check_output(['ps','-p',str(pid),'-o','command='],text=True)
    assert str(root/'target/debug/semantics-service') in command
    os.kill(pid,signal.SIGTERM);stopped=True
    for _ in range(100):
        try:
            urllib.request.urlopen(args.semantics_origin+'/health',timeout=.2).close()
        except OSError:break
        time.sleep(.05)
    pending=api('/api/user-tables',body,expected=202);created.append(pending)
    f.check('Registration outage is explicit pending state',pending['status'],'pending_registration')
    f.check('Pending definition is retained for recovery',f.sql('SELECT pending_source IS NOT NULL FROM user_tables WHERE id='+f.literal(pending['id'])),'t')
    restart()
    ready=api('/api/user-tables',body,expected=201)
    f.check('Retry preserves the committed physical table',ready['id'],pending['id'])
    f.check('Retry completes registration',ready['status'],'ready')
    f.check('Retry does not import initial rows twice',api('/api/sql/query',{'sql':'SELECT count(*) FROM "'+ready['assetPath']+'"'})['rows'],[[1]])
    # A credential confined to exactly one personal asset can register that asset.
    narrow_slug=slug+'_native';path=f'users/{owner}/tables/{narrow_slug}';credential=token([path])
    narrow=api('/api/user-tables',{**body,'name':narrow_slug},credential,201);created.append(narrow)
    f.check('Exact-path native grants can create their permitted table',narrow['status'],'ready')
    f.check('Native catalog preserves the exact asset scope',[a['asset_path'] for a in api('/api/semantics/catalog',bearer=credential)['assets']],[path])
    api('/api/sql/query',{'sql':'SELECT * FROM "'+ready['assetPath']+'"'},credential,400)
    f.check('Native query cannot widen its asset scope',True,True)
    api('/v1/assets',{'asset_path':path,'source':'type: table'},credential,404,args.semantics_origin)
    f.check('Consumer credentials cannot register arbitrary SQL bindings',True,True)
    current=json.loads(receipt_file.read_text());os.kill(current['semantics'],signal.SIGTERM);stopped=True
    for _ in range(100):
        try:urllib.request.urlopen(args.semantics_origin+'/health',timeout=.2).close()
        except OSError:break
        time.sleep(.05)
    restart()
    f.check('Restart preserves runtime definitions',[a['asset_path'] for a in api('/api/semantics/catalog',bearer=credential)['assets']],[path])
    f.check('Restart preserves runtime table data',api('/api/sql/query',{'sql':'SELECT value FROM "'+path+'"'},credential)['rows'],[[7]])
    extra_session=secrets.token_urlsafe(32);digest=b64(hashlib.sha256(extra_session.encode()).digest())
    f.sql("INSERT INTO auth_sessions(token_hash,user_id,provider_id) VALUES("+f.literal(digest)+','+f.literal(owner)+",'fixture')")
    session_credential=token([path],session=extra_session)
    api('/api/semantics/catalog',bearer=session_credential)
    f.sql('DELETE FROM auth_sessions WHERE token_hash='+f.literal(digest));extra_session=None
    api('/api/semantics/catalog',bearer=session_credential,expected=401)
    api('/v1/catalog',bearer=session_credential,expected=401,origin=args.semantics_origin)
    f.check('Delegated metadata access follows parent-session revocation',True,True)
except Exception as error:failure=str(error)
finally:
    try:
        if stopped:restart()
        if extra_session:f.sql('DELETE FROM auth_sessions WHERE token_hash='+f.literal(b64(hashlib.sha256(extra_session.encode()).digest())))
        for item in reversed(created):
            path=item['assetPath'];identifier=item['id']
            sem_sql('DELETE FROM invocation_bindings WHERE asset_path='+f.literal(path)+'; DELETE FROM assets WHERE asset_path='+f.literal(path)+'; DELETE FROM asset_definitions WHERE asset_path='+f.literal(path)+';')
            location=f.sql("SELECT physical_schema||'.'||physical_table FROM user_tables WHERE id="+f.literal(identifier))
            f.sql('DROP TABLE IF EXISTS '+location+'; DELETE FROM user_tables WHERE id='+f.literal(identifier)+';')
            f.check('Recovery fixture removed',sem_sql('SELECT count(*) FROM asset_definitions WHERE asset_path='+f.literal(path)),'0')
    except Exception as error:failure=(failure+'; ' if failure else '')+str(error)
print(json.dumps({'checks':f.CHECKS,**({'error':failure} if failure else {})}))
raise SystemExit(1 if failure else 0)
