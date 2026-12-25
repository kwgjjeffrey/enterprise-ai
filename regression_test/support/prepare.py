"""Start/stop an owned local API and loopback fixture login for Dev Suite regressions."""
import argparse
import json
import os
from pathlib import Path
import signal
import subprocess
import time
import urllib.request
from urllib.parse import urlparse

ROOT=Path(__file__).resolve().parents[2]
PRIVATE=Path(os.environ.get('ATS_REGRESSION_HOME','/tmp/ats-domain-regression'))
DB=os.environ.get('ATS_TEST_DATABASE_URL','postgresql://127.0.0.1/ats_domain_migration_check')
ORIGIN=os.environ.get('ATS_TEST_ORIGIN','http://127.0.0.1:4620')
FIXTURE_PORT=int(os.environ.get('ATS_TEST_FIXTURE_PORT','4621'))
FIXTURE_ORIGIN=f'http://127.0.0.1:{FIXTURE_PORT}'
SEMANTICS_ORIGIN=os.environ.get('ATS_TEST_SEMANTICS_ORIGIN','http://127.0.0.1:4622')
RECEIPT=PRIVATE/'processes.json'

def ready(url):
    try:
        with urllib.request.urlopen(url,timeout=1) as response:return response.status==200
    except OSError:return False

def wait(url,process):
    for _ in range(100):
        if process.poll() is not None:raise RuntimeError('Fixture process exited; inspect '+str(PRIVATE))
        if ready(url):return
        time.sleep(.1)
    raise RuntimeError('Fixture process did not become ready')

def stop():
    if not RECEIPT.exists():return
    receipt=json.loads(RECEIPT.read_text())
    for key,match in [('gateway','fixture.py serve'),('server','ats-server'),('semantics','semantics-service')]:
        pid=receipt.get(key)
        if not pid:continue
        result=subprocess.run(['ps','-p',str(pid),'-o','command='],capture_output=True,text=True)
        if match in result.stdout:
            os.kill(pid,signal.SIGTERM)
            for _ in range(50):
                try:os.kill(pid,0)
                except ProcessLookupError:break
                time.sleep(.1)
    RECEIPT.unlink(missing_ok=True)

parser=argparse.ArgumentParser();parser.add_argument('operation',choices=['start','stop']);parser.add_argument('--embedded',action='store_true',help='Use the production-style embedded Semantics service with the isolated owner as administrator');parser.add_argument('--web-dir',default=str(ROOT/'frontend/dist'));args=parser.parse_args()
if args.operation=='stop':stop();print(json.dumps({'stopped':True}));raise SystemExit()
assert DB.rsplit('/',1)[-1].startswith('ats_domain_'),'Use an isolated domain regression database'
if RECEIPT.exists() and ready(ORIGIN+'/api/health') and ready(FIXTURE_ORIGIN+'/health') and ready(SEMANTICS_ORIGIN+'/health'):
    print(json.dumps({'ready':True,'reused':True}));raise SystemExit()
if ready(ORIGIN+'/api/health') or ready(FIXTURE_ORIGIN+'/health'):
    raise SystemExit('The fixture ports are already occupied by unmanaged processes. Stop those explicitly first.')
PRIVATE.mkdir(parents=True,exist_ok=True,mode=0o700)
roles=['owner','collaborator','evaluator','interviewer','unrelated']
config={'public_origin':ORIGIN,'providers':[{'id':'fixture','label':'Regression','issuer':'https://fixture.example.test','authorization_endpoint':'https://fixture.example.test/auth','token_endpoint':'https://fixture.example.test/token','jwks_uri':'https://fixture.example.test/keys','client_id':'regression','client_secret':'isolated-fixture','allowed_emails':[r+'@regression.example.test' for r in roles]}]}
file=PRIVATE/'auth.json';file.write_text(json.dumps(config));file.chmod(0o600)
name=DB.rsplit('/',1)[-1]
exists=subprocess.run(['psql','postgres','-XAtq','-c',"SELECT 1 FROM pg_database WHERE datname='"+name+"'"],capture_output=True,text=True,check=True).stdout.strip()
if not exists:subprocess.run(['createdb',name],check=True)
# The asset browser and SQL executor use the same live Semantics service.
private_key=PRIVATE/'agent-private.pem';public_key=PRIVATE/'agent-public.pem'
if not private_key.exists():
    subprocess.run(['openssl','genrsa','-out',str(private_key),'2048'],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    private_key.chmod(0o600)
subprocess.run(['openssl','rsa','-in',str(private_key),'-pubout','-out',str(public_key)],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
sem_name=name+'_semantics';sem_db=DB.rsplit('/',1)[0]+'/'+sem_name
exists=subprocess.run(['psql','postgres','-XAtq','-c',"SELECT 1 FROM pg_database WHERE datname='"+sem_name+"'"],capture_output=True,text=True,check=True).stdout.strip()
if not exists:subprocess.run(['createdb',sem_name],check=True)
subprocess.run(['psql',sem_db,'-c','CREATE EXTENSION IF NOT EXISTS vector'],check=True,stdout=subprocess.DEVNULL)
sem_config=PRIVATE/'semantics.json'
sem_config.write_text(json.dumps({'listen':urlparse(SEMANTICS_ORIGIN).netloc,'asset_dir':str(ROOT/'semantic-assets'),
    'issuers':[{'issuer':ORIGIN,'audience':SEMANTICS_ORIGIN,'public_key':str(public_key),'asset_prefixes':['recruitment','users'],'introspection_url':ORIGIN+'/api/auth/agent/me'}],
    'targets':{'recruitment':ORIGIN},'embedding':None,'browser_auth':None,
    'access':{'issuer':ORIGIN,'administrators':['owner']} if args.embedded else None}))
web=Path(args.web_dir).resolve();assert (web/'index.html').is_file(),'Supply an existing unmodified frontend build with --web-dir'
env={**os.environ,'DATABASE_URL':DB,'ATS_AUTH_CONFIG':str(file),'ATS_SERVER_ADDR':urlparse(ORIGIN).netloc,'ATS_FRONTEND_DIR':str(web),'ATS_VIDEO_SECRET':'isolated-domain-regression-secret-20261116','ATS_VIDEO_ORIGIN':ORIGIN}
env.update({'ATS_AGENT_PRIVATE_KEY':str(private_key),'ATS_AGENT_PUBLIC_KEY':str(public_key),'ATS_SEMANTICS_ORIGIN':SEMANTICS_ORIGIN,'ATS_SEMANTICS_API_ORIGIN':SEMANTICS_ORIGIN})
env.pop('ATS_REQUIRE_AUTH',None)
env.pop('ATS_EMBEDDED_SEMANTICS_CONFIG',None)
if args.embedded:
    env.update({'ATS_EMBEDDED_SEMANTICS_CONFIG':str(sem_config),'SEMANTICS_DATABASE_URL':sem_db})
log=(PRIVATE/'server.log').open('a');gateway_log=(PRIVATE/'gateway.log').open('a')
server=subprocess.Popen([os.environ.get('ATS_TEST_SERVER_BINARY',str(ROOT/'target/debug/ats-server'))],cwd=ROOT,env=env,stdout=log,stderr=log,start_new_session=True)
receipt={'server':server.pid};RECEIPT.write_text(json.dumps(receipt));RECEIPT.chmod(0o600)
try:
    wait(ORIGIN+'/api/health',server)
    if args.embedded:
        wait(SEMANTICS_ORIGIN+'/health',server)
    else:
        semantics_log=(PRIVATE/'semantics.log').open('a')
        semantics=subprocess.Popen([str(ROOT/'target/debug/semantics-service')],cwd=ROOT,env={**env,'SEMANTICS_CONFIG':str(sem_config),'SEMANTICS_DATABASE_URL':sem_db},stdout=semantics_log,stderr=semantics_log,start_new_session=True)
        receipt['semantics']=semantics.pid;RECEIPT.write_text(json.dumps(receipt));wait(SEMANTICS_ORIGIN+'/health',semantics)
    subprocess.run(['psql',DB,'-v','application_role='+os.environ.get('USER',''),'-f',str(ROOT/'deploy/aliyun/configure-sql-reader.sql')],check=True,stdout=subprocess.DEVNULL)
    subprocess.run(['python3',str(ROOT/'regression_test/support/fixture.py'),'bootstrap'],env=env,check=True,stdout=subprocess.DEVNULL)
    if name == 'ats_domain_enterprise' and urlparse(DB).hostname == '127.0.0.1':
        subprocess.run(['psql', DB, '-X', '-v', 'ON_ERROR_STOP=1', '-f', str(ROOT/'server/fixtures/message-mocks.sql')], check=True, stdout=subprocess.DEVNULL)
    gateway=subprocess.Popen(['python3',str(ROOT/'regression_test/support/fixture.py'),'serve'],cwd=ROOT,env=env,stdout=gateway_log,stderr=gateway_log,start_new_session=True)
    receipt['gateway']=gateway.pid;RECEIPT.write_text(json.dumps(receipt));wait(FIXTURE_ORIGIN+'/health',gateway)
except Exception:
    stop();raise
print(json.dumps({'ready':True,'origin':ORIGIN,'database':name,'privateDirectory':str(PRIVATE)}))
