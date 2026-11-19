"""Owned legacy-DB migration plus actual signed OIDC / PKCE registration checks."""
import base64,hashlib,json,os,secrets,socket,subprocess,tempfile,threading,time,urllib.parse,urllib.request,urllib.error,uuid
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
CHECKS=[]
def check(name,actual,expected=True):
    CHECKS.append({'name':name,'actual':actual,'expected':expected});assert actual==expected,name

def lit(s):return "'"+str(s).replace("'","''")+"'"
def sql(db,q):
    r=subprocess.run(['psql',db,'-XAtq','-v','ON_ERROR_STOP=1'],input=q,text=True,capture_output=True)
    if r.returncode:raise RuntimeError(r.stderr[-1600:])
    return r.stdout.strip()
def free_port():
    with socket.socket() as s:s.bind(('127.0.0.1',0));return s.getsockname()[1]
def b64(b):return base64.urlsafe_b64encode(b).decode().rstrip('=')
private=Path(tempfile.mkdtemp(prefix='ats-readable-identity-'));tag=uuid.uuid4().hex[:12];database='ats_domain_identity_'+tag;semdb=database+'_semantics';processes=[];mock=None
try:
    for template,name in [('ats_domain_user_id_legacy_template',database),('ats_domain_user_id_legacy_semantics',semdb)]:subprocess.run(['createdb','--template='+template,name],check=True,stdout=subprocess.DEVNULL)
    old=sql(database,"SELECT id FROM auth_users WHERE subject='domain-regression-owner'")
    unrelated=sql(database,"SELECT id FROM auth_users WHERE subject='domain-regression-unrelated'")
    tableid=str(uuid.uuid4());buildid=str(uuid.uuid4());oldpath='users/'+old+'/tables/identity_probe';oldpage='users/'+old+'/pages/identity_probe';schema='u_'+old.replace('-','')
    sql(database,"BEGIN; CREATE SCHEMA IF NOT EXISTS "+schema+"; CREATE TABLE "+schema+".identity_probe(amount numeric); INSERT INTO "+schema+".identity_probe VALUES(87.125); ALTER TABLE "+schema+".identity_probe ENABLE ROW LEVEL SECURITY; ALTER TABLE "+schema+".identity_probe FORCE ROW LEVEL SECURITY; CREATE POLICY personal_owner ON "+schema+".identity_probe USING(current_setting('ats.actor',true)="+lit(old)+") WITH CHECK(current_setting('ats.actor',true)="+lit(old)+"); GRANT USAGE ON SCHEMA "+schema+" TO ats_sql_reader; GRANT SELECT ON "+schema+".identity_probe TO ats_sql_reader; INSERT INTO user_tables(id,owner_id,name,asset_path,physical_schema,physical_table) VALUES("+lit(tableid)+','+lit(old)+",'identity_probe',"+lit(oldpath)+','+lit(schema)+",'identity_probe'); INSERT INTO user_page_builds(id,owner_id,name,version,page_schema,files,ready) VALUES("+lit(buildid)+','+lit(old)+",'identity_probe','legacy','{}','[]',true); INSERT INTO user_pages VALUES("+lit(oldpage)+','+lit(old)+','+lit(buildid)+",now()); COMMIT;")
    grant_id=sql(database,"INSERT INTO auth_agent_grants(user_id,provider_id,refresh_hash) VALUES("+lit(old)+",'fixture',"+lit(b64(hashlib.sha256(b'identity-fixture-refresh').digest()))+") RETURNING id")
    sql(database,"UPDATE user_tables SET physical_schema='public' WHERE id="+lit(tableid))
    denied=subprocess.run([str(ROOT/'target/debug/ats-server'),'--migrate-only'],env={**os.environ,'DATABASE_URL':'postgresql://127.0.0.1/'+database},capture_output=True)
    check('Migration rejects a registry redirected to a system schema',denied.returncode!=0)
    check('Rejected migration leaves account types and data unchanged',sql(database,"SELECT data_type FROM information_schema.columns WHERE table_name='auth_users' AND column_name='id'"),'uuid')
    sql(database,'UPDATE user_tables SET physical_schema='+lit(schema)+' WHERE id='+lit(tableid))
    document={'x-input-schema':{'properties':{'legacy_paths':{'type':'string'}}},'type':'table','description':'Owned migration probe','columns':[{'name':'amount','type':'numeric'}],'invocation':{'kind':'sql','target':'recruitment','source':'recruitment','endpoint':'/api/sql/query','schema':schema,'table':'identity_probe'}}
    document['x-probe']=schema+'_suffix'
    pending={'type':'table','display_name':'identity_probe','description':'Owned migration probe','columns':[{'name':'amount','type':'numeric','description':schema+'_suffix','nullable':True}],'invocation':document['invocation'].copy(),'provenance':{'kind':'file_import','name':'fixture.csv','sha256':'a'*64,'row_count':1,'table_id':tableid}}
    import_key=str(uuid.uuid4());original_source=json.dumps(pending,sort_keys=True,separators=(',',':'),ensure_ascii=False)
    fingerprint=hashlib.sha256((original_source+'|1|'+'a'*64+'|fixture.csv').encode()).hexdigest()
    sql(database,'UPDATE user_tables SET pending_source='+lit(original_source)+',import_key='+lit(import_key)+',import_fingerprint='+lit(fingerprint)+",source_name='fixture.csv',source_sha256="+lit('a'*64)+',expected_rows=1,imported_rows=1 WHERE id='+lit(tableid))
    manual_id=str(uuid.uuid4());manual={k:v for k,v in pending.items() if k!='provenance'};manual['display_name']='identity_manual'
    manual['invocation']={**pending['invocation'],'table':'identity_manual'}
    sql(database,'CREATE TABLE '+schema+'.identity_manual(amount numeric); INSERT INTO '+schema+'.identity_manual VALUES(19); ALTER TABLE '+schema+'.identity_manual ENABLE ROW LEVEL SECURITY; ALTER TABLE '+schema+'.identity_manual FORCE ROW LEVEL SECURITY; CREATE POLICY personal_owner ON '+schema+'.identity_manual USING(current_setting(\'ats.actor\',true)='+lit(old)+'); GRANT SELECT ON '+schema+'.identity_manual TO ats_sql_reader; INSERT INTO user_tables(id,owner_id,name,asset_path,pending_source,physical_schema,physical_table) VALUES('+lit(manual_id)+','+lit(old)+",'identity_manual',"+lit('users/'+old+'/tables/identity_manual')+','+lit(json.dumps(manual,sort_keys=True,separators=(',',':')))+','+lit(schema)+",'identity_manual')")
    port=free_port();origin='http://127.0.0.1:'+str(port);mport=free_port();mockorigin='http://127.0.0.1:'+str(mport);sport=free_port();semorigin='http://127.0.0.1:'+str(sport)
    sql(semdb,"INSERT INTO asset_definitions VALUES("+lit(oldpath)+','+lit(json.dumps(document))+",'runtime',"+lit(origin)+','+lit(old)+",now())")
    migrated=subprocess.run([str(ROOT/'target/debug/ats-server'),'--migrate-only'],env={**os.environ,'DATABASE_URL':'postgresql://127.0.0.1/'+database},stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
    assert migrated.returncode==0,migrated.stderr[-1500:]
    check('Existing accounts become readable IDs',sql(database,"SELECT id FROM auth_users WHERE subject='domain-regression-owner'"),'owner')
    check('Old Agent grants require normal reauthorization',sql(database,'SELECT revoked FROM auth_agent_grants WHERE id='+lit(grant_id)),'t')
    check('Historical session foreign keys follow the same account',sql(database,"SELECT count(*)>0 FROM auth_sessions WHERE user_id='owner'"),'t')
    check('Build ownership and build identity survive',sql(database,'SELECT owner_id FROM user_page_builds WHERE id='+lit(buildid)),'owner')
    check('Personal table registry and schema are canonical',sql(database,'SELECT asset_path||\'|\'||physical_schema FROM user_tables WHERE id='+lit(tableid)),'users/owner/tables/identity_probe|u_owner')
    check('Pending definitions follow the canonical schema',sql(database,"SELECT pending_source::jsonb->'invocation'->>'schema' FROM user_tables WHERE id="+lit(tableid)),'u_owner')
    check('Schema migration preserves unrelated user-authored strings',sql(database,"SELECT pending_source::jsonb->'columns'->0->>'description' FROM user_tables WHERE id="+lit(tableid)),schema+'_suffix')
    check('Personal table bytes survive migration',sql(database,"BEGIN; SET LOCAL ROLE ats_sql_reader; SELECT set_config('ats.actor','owner',true); SELECT amount FROM u_owner.identity_probe; ROLLBACK;").splitlines()[-1],'87.125')
    check('Another account still cannot see personal rows',sql(database,"BEGIN; SET LOCAL ROLE ats_sql_reader; SELECT set_config('ats.actor','unrelated',true); SELECT count(*) FROM u_owner.identity_probe; ROLLBACK;").splitlines()[-1],'0')
    check('Identity updates are rejected',subprocess.run(['psql',database,'-Xq','-v','ON_ERROR_STOP=1','-c',"UPDATE auth_users SET id='renamed' WHERE id='owner'"],capture_output=True).returncode!=0)
    plan=private/'semantics-plan.json';tool=[os.sys.executable,str(ROOT/'deploy/aliyun/migrate-user-identities.py')];args=['--ats-database',database,'--semantics-database',semdb,'--issuer',origin,'--plan',str(plan)]
    subprocess.run([*tool,'plan',*args],check=True,stdout=subprocess.DEVNULL);subprocess.run([*tool,'apply',*args],check=True,stdout=subprocess.DEVNULL)
    check('Runtime asset ownership and old path provenance migrate together',sql(semdb,"SELECT owner_subject||'|'||(source::jsonb->'legacy_paths'->>0) FROM asset_definitions WHERE asset_path='users/owner/tables/identity_probe'"),'owner|'+oldpath)
    check('Metadata migration preserves business fields named legacy_paths',sql(semdb,"SELECT source::jsonb->'x-input-schema'->'properties'->'legacy_paths'->>'type' FROM asset_definitions WHERE asset_path='users/owner/tables/identity_probe'"),'string')
    # The mock is a real issuer: signed ID token, checked nonce/audience and PKCE.
    key=private/'issuer.pem';subprocess.run(['openssl','genrsa','-out',str(key),'2048'],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL);key.chmod(0o600)
    modulus=subprocess.check_output(['openssl','rsa','-in',str(key),'-noout','-modulus'],stderr=subprocess.DEVNULL).decode().strip().split('=')[1]
    jwks={'keys':[{'kty':'RSA','kid':'fixture','alg':'RS256','use':'sig','n':b64(bytes.fromhex(modulus)),'e':'AQAB'}]};identity={};codes={}
    class Mock(BaseHTTPRequestHandler):
        def log_message(self,*args):pass
        def do_GET(self):
            u=urllib.parse.urlsplit(self.path);q=urllib.parse.parse_qs(u.query)
            if u.path=='/jwks':
                data=json.dumps(jwks).encode();self.send_response(200);self.end_headers();self.wfile.write(data);return
            code=secrets.token_urlsafe(24);codes[code]=(dict(identity),q)
            self.send_response(302);self.send_header('Location',q['redirect_uri'][0]+'?'+urllib.parse.urlencode({'code':code,'state':q['state'][0]}));self.end_headers()
        def do_POST(self):
            q=urllib.parse.parse_qs(self.rfile.read(int(self.headers['Content-Length'])).decode());person,authorization=codes.pop(q['code'][0])
            assert b64(hashlib.sha256(q['code_verifier'][0].encode()).digest())==authorization['code_challenge'][0]
            payload={'iss':'https://fixture.example.test','aud':'fixture-client','exp':int(time.time())+300,'iat':int(time.time()),'nonce':authorization['nonce'][0],'email_verified':True,**person}
            unsigned=b64(json.dumps({'alg':'RS256','kid':'fixture'}).encode())+'.'+b64(json.dumps(payload).encode());signature=subprocess.check_output(['openssl','dgst','-sha256','-sign',str(key)],input=unsigned.encode())
            data=json.dumps({'id_token':unsigned+'.'+b64(signature)}).encode();self.send_response(200);self.end_headers();self.wfile.write(data)
    mock=ThreadingHTTPServer(('127.0.0.1',mport),Mock);threading.Thread(target=mock.serve_forever,daemon=True).start()
    providers=[]
    for name,claim in [('fixture',None),('enterprise','employee_login')]:
        p={'id':name,'label':name,'issuer':'https://fixture.example.test','authorization_endpoint':mockorigin+'/authorize','token_endpoint':mockorigin+'/token','jwks_uri':mockorigin+'/jwks','client_id':'fixture-client','client_secret':'fixture-only','allowed_emails':['alice@one.test','alice@two.test','changed@one.test','person@enterprise.test','owner@regression.example.test','unrelated@regression.example.test']}
        if claim:p['user_id_claim']=claim
        providers.append(p)
    auth=private/'auth.json';auth.write_text(json.dumps({'public_origin':origin,'providers':providers}));auth.chmod(0o600)
    pub=private/'issuer.pub';subprocess.run(['openssl','rsa','-in',str(key),'-pubout','-out',str(pub)],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    semconfig=private/'semantics.json';semconfig.write_text(json.dumps({'listen':'127.0.0.1:'+str(sport),'asset_dir':str(ROOT/'semantic-assets'),'issuers':[{'issuer':origin,'audience':semorigin,'public_key':str(pub),'asset_prefixes':['recruitment','users'],'introspection_url':origin+'/api/auth/agent/me'}],'targets':{'recruitment':origin},'embedding':None,'browser_auth':None}))
    gate=private/'upgrade.guard'
    env={**os.environ,'SERVICE_UPGRADE_GUARD':str(gate),'DATABASE_URL':'postgresql://127.0.0.1/'+database,'ATS_AUTH_CONFIG':str(auth),'ATS_SERVER_ADDR':'127.0.0.1:'+str(port),'ATS_AGENT_PRIVATE_KEY':str(key),'ATS_AGENT_PUBLIC_KEY':str(pub),'ATS_SEMANTICS_ORIGIN':semorigin,'ATS_SEMANTICS_API_ORIGIN':semorigin,'SEMANTICS_CONFIG':str(semconfig),'SEMANTICS_DATABASE_URL':'postgresql://127.0.0.1/'+semdb}
    for binary in ['ats-server','semantics-service']:
        log=(private/(binary+'.log')).open('wb');processes.append(subprocess.Popen([str(ROOT/'target/debug'/binary)],env=env,stdout=log,stderr=log))
    for url in [origin+'/api/health',semorigin+'/health']:
        for _ in range(100):
            try:
                if urllib.request.urlopen(url,timeout=1).status==200:break
            except OSError:time.sleep(.1)
        else:raise RuntimeError('Owned identity test service did not start; logs in '+str(private))
    def login(person,provider='fixture'):
        import http.cookiejar
        identity.clear();identity.update(person);jar=http.cookiejar.CookieJar();client=urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar),urllib.request.ProxyHandler({}));client.open(origin+'/api/auth/'+provider+'/login?returnTo=/api/auth/session',timeout=10).read();return client,json.load(client.open(origin+'/api/auth/session'))['user']
    try:
        urllib.request.urlopen(urllib.request.Request(origin+'/api/auth/agent/token',data=json.dumps({'refreshToken':'identity-fixture-refresh'}).encode(),headers={'Content-Type':'application/json'}),timeout=5);rejected=False
    except urllib.error.HTTPError as error:rejected=error.code==401
    check('Old refresh credentials use the ordinary authorization rejection',rejected)
    alice,user=login({'sub':'readable-one','email':'alice@one.test','name':'Alice'})
    check('Verified first registration uses email prefix',user['id'],'alice')
    second,other=login({'sub':'readable-two','email':'alice@two.test','name':'Other Alice'})
    check('Different identities with the same prefix cannot collide',other['id']!='alice' and other['id'].startswith('alice-'))
    again,user=login({'sub':'readable-one','email':'changed@one.test','name':'Changed Name'})
    check('Email/profile changes never rename the existing ID',user['id'],'alice')
    enterprise,user=login({'sub':'enterprise-one','email':'person@enterprise.test','name':'Person','employee_login':'engineer.one'},'enterprise')
    check('Configured verified SSO claim supplies the ID',user['id'],'engineer.one')
    login({'sub':'enterprise-one','email':'person@enterprise.test','name':'Person','employee_login':'different'},'enterprise')
    check('SSO claim changes do not rename an existing account',sql(database,"SELECT id FROM auth_users WHERE subject='enterprise-one'"),'engineer.one')
    _,user=login({'sub':'enterprise-one','email':'person@enterprise.test','name':'Person'},'enterprise')
    check('An existing SSO identity no longer depends on the initial ID seed claim',user['id'],'engineer.one')
    try:login({'sub':'enterprise-missing','email':'person@enterprise.test','name':'Missing claim'},'enterprise');rejected=False
    except urllib.error.HTTPError:rejected=True
    check('A first SSO registration without its configured account claim is rejected',rejected)
    check('Rejected first registration creates no account',sql(database,"SELECT count(*) FROM auth_users WHERE subject='enterprise-missing'"),'0')
    gate.touch()
    try:
        try:enterprise.open(origin+'/api/auth/enterprise/login',timeout=5);blocked=False
        except urllib.error.HTTPError as e:blocked=e.code==503
        check('Upgrade guard blocks signed-in traffic during the cutover',blocked)
        try:urllib.request.urlopen(origin+'/api/auth/fixture/login',timeout=5);blocked=False
        except urllib.error.HTTPError as error:blocked=error.code==503
        check('Upgrade guard blocks anonymous login attempts too',blocked)
        check('Readiness remains available behind the upgrade guard',urllib.request.urlopen(origin+'/api/health',timeout=5).status,200)
        try:urllib.request.urlopen(urllib.request.Request(semorigin+'/v1/assets',data=b'{}',headers={'Content-Type':'application/json'}),timeout=5);blocked=False
        except urllib.error.HTTPError as e:blocked=e.code==503
        check('Upgrade guard also blocks Semantics writes',blocked)
    finally:gate.unlink()
    # Reuse a migrated authenticated session without a second identity system.
    cookie=secrets.token_urlsafe(32);sql(database,"INSERT INTO auth_sessions(token_hash,user_id,provider_id) VALUES("+lit(b64(hashlib.sha256(cookie.encode()).digest()))+",'owner','fixture')")
    def call(path,data=None):
        r=urllib.request.Request(origin+path,data=json.dumps(data).encode() if data is not None else None,headers={'Cookie':'ats-session='+cookie,'Origin':origin,'Content-Type':'application/json'})
        return json.load(urllib.request.urlopen(r,timeout=10))
    body={'name':'identity_probe','description':'Owned migration probe','columns':pending['columns'],'importKey':import_key,'expectedRows':1,'sourceName':'fixture.csv','sourceSha256':'a'*64}
    check('A pending file import resumes using its original receipt',call('/api/user-tables/imports',body)['status'],'pending_registration')
    check('A pending registration resumes under the migrated owner',call('/api/user-tables/imports/'+tableid+'/complete',{})['status'],'ready')
    check('A repeated receipt stays ready without reimporting rows',call('/api/user-tables/imports',body)['importedRows'],1)
    try:call('/api/user-tables/imports',{**body,'sourceSha256':'b'*64});conflict=False
    except urllib.error.HTTPError as error:conflict=error.code==409
    check('Legacy receipt compatibility still rejects different files',conflict)
    check('A non-file pending definition also retries after canonical JSON migration',call('/api/user-tables',{'name':'identity_manual','description':manual['description'],'columns':manual['columns']})['status'],'ready')
    check('Republishing preserves the historical semantic path',sql(semdb,"SELECT source::jsonb->'legacy_paths'->>0 FROM asset_definitions WHERE asset_path='users/owner/tables/identity_probe'"),oldpath)
    check('Canonical personal SQL executes with migrated RLS',call('/api/sql/query',{'query':'SELECT amount FROM "users/owner/tables/identity_probe"'})['rows'],[[87.125]])
    check('Historical SQL references resolve to the same protected binding',call('/api/sql/query',{'query':'SELECT amount FROM "'+oldpath+'"'})['rows'],[[87.125]])
    check('Old page URL resolves to its unchanged build',call('/api/pages/open?asset_path='+urllib.parse.quote(oldpage))['buildId'],buildid)
    check('Canonical page identity is returned for old links',call('/api/pages/open?asset_path='+urllib.parse.quote(oldpage))['assetPath'],'users/owner/pages/identity_probe')
    catalog=call('/api/semantics/catalog')['assets'];check('Discovery exposes only the canonical asset path',sum(a['asset_path']==oldpath for a in catalog),0)
    check('The migrated personal asset remains discoverable',any(a['asset_path']=='users/owner/tables/identity_probe' for a in catalog))
finally:
    if mock:mock.shutdown()
    for process in processes:
        process.terminate()
        try:process.wait(timeout=8)
        except subprocess.TimeoutExpired:process.kill();process.wait()
    for db in [semdb,database]:subprocess.run(['dropdb','--if-exists',db],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
print(json.dumps({'checks':CHECKS,'privateLogs':str(private)}))
