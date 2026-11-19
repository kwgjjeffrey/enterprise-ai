"""Own temporary production assets under an isolated acceptance account only."""
import argparse,base64,http.client,json,os,shlex,socket,ssl,subprocess,sys,urllib.parse,urllib.request,uuid
from pathlib import Path

p=argparse.ArgumentParser();p.add_argument('operation',choices=['prepare','cleanup']);p.add_argument('--directory',required=True);a=p.parse_args()
directory=Path(a.directory);auth=json.loads((directory/'bindings.json').read_text());receipt=directory/'assets.json'
assert auth['origin']=='https://recruitment.zhiyuanwangluo.online'
def request(path,body=None,expected=200):
    if os.environ.get('ATS_ACCEPTANCE_HTTPS_TUNNEL_PORT'):
        host=urllib.parse.urlsplit(auth['origin']).hostname
        connection=http.client.HTTPSConnection(host,timeout=30)
        def connect():connection.sock=ssl.create_default_context().wrap_socket(socket.create_connection(('127.0.0.1',int(os.environ['ATS_ACCEPTANCE_HTTPS_TUNNEL_PORT'])),timeout=30),server_hostname=host)
        connection.connect=connect
        try:
            connection.request('GET' if body is None else 'POST',path,body=None if body is None else json.dumps(body).encode(),headers={'Content-Type':'application/json','Origin':auth['origin'],'Cookie':'__Host-ats-session='+auth['token']})
            response=connection.getresponse();assert response.status==expected,(response.status,response.read())
            return json.loads(response.read())
        finally:connection.close()
    req=urllib.request.Request(auth['origin']+path,data=None if body is None else json.dumps(body).encode(),headers={'Content-Type':'application/json','Origin':auth['origin'],'Cookie':'__Host-ats-session='+auth['token']})
    with urllib.request.urlopen(req,timeout=30) as response:
        assert response.status==expected
        return json.load(response)
if a.operation=='prepare':
    assert not receipt.exists(),'Clean the owned assets first'
    name='identity_probe_'+uuid.uuid4().hex[:8];state={'name':name,'actor':auth['id'],'builds':[],'tables':[],'assets':[]}
    def remember():receipt.write_text(json.dumps(state));receipt.chmod(0o600)
    remember()
    table=request('/api/user-tables',{'name':name,'columns':[{'name':'amount','type':'numeric'}],'rows':[{'amount':87.125}]},expected=201)
    state['tables'].append(table['id']);state['assets'].append(table['assetPath']);state['table']=table;remember()
    sys.path.insert(0,str(Path(__file__).resolve().parents[2]/'skill/recruitment-superpower/builder/page'))
    from page_project import validate_dist,source_files,source_digest
    project=Path('/tmp/ats-mf-formal-project');files,page,_=validate_dist(project)
    build=request('/api/pages/builds',{'name':name,'version':'identity-check','page':page,'files':files})
    state['builds'].append(build['id']);state['assets'].append(build['assetPath']);remember()
    def upload(items,root,endpoint):
        for item in items:
            raw=(root/item['path']).read_bytes()
            for offset in range(0,max(1,len(raw)),48*1024):request(endpoint,{'path':item['path'],'offset':offset,'content':base64.b64encode(raw[offset:offset+48*1024]).decode()})
    upload(files,project/'dist','/api/pages/builds/'+build['id']+'/files')
    source=source_files(project)
    request('/api/pages/builds/'+build['id']+'/source',{'sourceSha256':source_digest(project),'files':source,'compiledFiles':files})
    upload(source,project,'/api/pages/builds/'+build['id']+'/source/files')
    request('/api/pages/builds/'+build['id']+'/source/complete',{})
    state['page']=request('/api/pages/builds/'+build['id']+'/activate',{});remember();print(json.dumps({'prepared':True}))
else:
    state=json.loads(receipt.read_text());assert state['actor']==auth['id']
    remote=r'''import json,re,shutil,subprocess,sys,uuid
from pathlib import Path
v=json.load(sys.stdin);actor=v['actor'];name=v['name']
assert re.fullmatch(r'[a-z0-9][a-z0-9._-]{0,47}',actor) and re.fullmatch(r'identity_probe_[a-f0-9]{8}',name)
def sql(db,q):return subprocess.check_output(['runuser','-u','postgres','--','psql',db,'-XAtq','-v','ON_ERROR_STOP=1','-c',q],text=True).strip()
for id in v['tables']:
 id=str(uuid.UUID(id));assert sql('recruitment',f"SELECT count(*) FROM user_tables WHERE id='{id}' AND owner_id='{actor}' AND name='{name}'")=='1'
 sql('recruitment',f'DROP TABLE "u_{actor}"."{name}"; DELETE FROM user_tables WHERE id=\'{id}\';')
for id in v['builds']:
 id=str(uuid.UUID(id));assert sql('recruitment',f"SELECT count(*) FROM user_page_builds WHERE id='{id}' AND owner_id='{actor}' AND name='{name}'")=='1'
 sql('recruitment',f"DELETE FROM user_pages WHERE build_id='{id}'; DELETE FROM user_page_builds WHERE id='{id}';")
 for folder in [Path('/opt/recruitment/user-pages')/id,Path('/opt/recruitment/user-pages/.sources')/id]:shutil.rmtree(folder,ignore_errors=True)
for asset in v['assets']:
 assert asset in [f'users/{actor}/{kind}/{name}' for kind in ['tables','pages']]
 sql('semantics',';'.join(f"DELETE FROM {t} WHERE asset_path='{asset}'" for t in ['documents','invocation_bindings','assets','asset_definitions']))
sql('recruitment',f'DROP SCHEMA IF EXISTS "u_{actor}";')
print(json.dumps({'removed':True}))
'''
    subprocess.run(['ssh','aliyun-server-2g','python3 -c '+shlex.quote(remote)],input=json.dumps(state),text=True,check=True);receipt.unlink()
