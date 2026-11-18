"""Two authenticated owners publish the same precompiled name/version independently."""
import argparse,base64,json,shutil,subprocess,sys,uuid
from pathlib import Path
import fixture as f

p=argparse.ArgumentParser()
for name in ['database-url','api-origin','fixture-directory','semantics-database-url']:p.add_argument('--'+name,required=True)
p.add_argument('--project',default='/tmp/ats-mf-formal-project');a=p.parse_args()
f.DB=a.database_url;f.ORIGIN=a.api_origin;f.PRIVATE=Path(a.fixture_directory);f.BINDINGS=f.PRIVATE/'bindings.json'
sys.path.insert(0,str(Path(__file__).resolve().parents[2]/'skill/recruitment-superpower/builder/page'))
from page_project import validate_dist, source_files, source_digest
project=Path(a.project);files,page,remote=validate_dist(project)
name='namespace-probe-'+uuid.uuid4().hex[:10];created=[];assets=[]

def upload(role,version='v1',schema=None):
    payload={'name':name,'version':version,'page':schema or page,'files':files}
    build=f.request('/api/pages/builds',payload,role=role);created.append(build['id']);assets.append(build['assetPath'])
    for item in files:
        raw=(project/'dist'/item['path']).read_bytes()
        for offset in range(0,max(len(raw),1),48*1024):
            f.request('/api/pages/builds/'+build['id']+'/files',{'path':item['path'],'offset':offset,'content':base64.b64encode(raw[offset:offset+48*1024]).decode()},role=role)
    return build,payload

try:
    owner,payload=upload('owner');other,_=upload('unrelated')
    for build,role in [(owner,'owner'),(other,'unrelated')]:
        active=f.request('/api/pages/builds/'+build['id']+'/activate',{},role=role)
        f.check(role+' namespace is server-derived',active['namespace'],'users/'+f.bindings()['people'][role]['id'])
    f.check('Same name/version has independent user assets',owner['assetPath']!=other['assetPath'],True)
    f.check('Same name/version has independent immutable builds',owner['id']!=other['id'],True)
    repeated=f.request('/api/pages/builds',payload)
    f.check('Published begin is idempotent and ready',repeated['ready'] and repeated['id']==owner['id'],True)
    listed=f.request('/api/pages/builds')['builds'];match=next(b for b in listed if b['id']==owner['id'])
    f.check('Owner versions expose the actual active binding',match['active'] and match['assetPath']==owner['assetPath'],True)
    before=f.request('/api/pages/open?asset_path='+other['assetPath'],role='unrelated')['buildId']
    f.request('/api/pages/builds/'+owner['id']+'/activate',{})
    f.check('One owner activation leaves the other page unchanged',f.request('/api/pages/open?asset_path='+other['assetPath'],role='unrelated')['buildId'],before)
    # Source belongs to an exact immutable build and is not served as a static MF file.
    source=source_files(project);source_body={'sourceSha256':source_digest(project),'files':source,'compiledFiles':files}
    f.request('/api/pages/source',{'asset_path':owner['assetPath']},expected=404)
    f.request('/api/pages/source',{'asset_path':owner['assetPath']},role=None,expected=401)
    f.check('Source API requires authentication and a saved snapshot',True,True)
    f.request('/api/pages/builds/'+owner['id']+'/source',{**source_body,'compiledFiles':[]},expected=409)
    f.check('Source cannot bind to different compiled files',True,True)
    f.request('/api/pages/builds/'+owner['id']+'/source',source_body,role='unrelated',expected=404)
    f.check('Another actor cannot attach source to this build',True,True)
    invalid_source={**source_body,'files':[{'path':'.env','size':0,'sha256':'a'*64}]}
    f.request('/api/pages/builds/'+owner['id']+'/source',invalid_source,expected=400)
    f.check('Environment and traversal paths are rejected',True,True)
    f.request('/api/pages/builds/'+owner['id']+'/source',source_body)
    f.request('/api/pages/builds/'+owner['id']+'/source/complete',{},expected=400)
    f.check('Incomplete source cannot become readable',True,True)
    for item in source:
        raw=(project/item['path']).read_bytes()
        for offset in range(0,max(1,len(raw)),48*1024):
            chunk={'path':item['path'],'offset':offset,'content':base64.b64encode(raw[offset:offset+48*1024]).decode()}
            f.request('/api/pages/builds/'+owner['id']+'/source/files',chunk)
            f.request('/api/pages/builds/'+owner['id']+'/source/files',chunk)
    f.request('/api/pages/builds/'+owner['id']+'/source/complete',{})
    f.check('Source chunk replay and completion verify every file',True,True)
    meta=f.request('/api/pages/source',{'asset_path':owner['assetPath']},role='unrelated')
    f.check('Page code is shareable without inheriting data authorization',meta['files'],source)
    first=source[0]
    readback=f.request('/api/pages/source',{'asset_path':owner['assetPath'],'build_id':owner['id'],'path':first['path'],'offset':0})
    f.check('Source read is pinned to the compiled build',base64.b64decode(readback['content'])==(project/first['path']).read_bytes()[:48*1024],True)
    f.request('/api/pages/source',{'asset_path':owner['assetPath'],'path':'../../private'},expected=404)
    f.request('/api/pages/builds/'+owner['id']+'/source/files',{'path':first['path'],'offset':0,'content':''},expected=409)
    f.request('/api/pages/builds/'+owner['id']+'/source',{**source_body,'sourceSha256':'0'*64},expected=409)
    f.check('Saved source is immutable and only declared paths can be read',True,True)
    import urllib.request,urllib.error
    try:
        with urllib.request.urlopen(f.ORIGIN+'/page-files/.sources/'+owner['id']+'/'+first['path']) as response:status,raw=response.status,response.read()
    except urllib.error.HTTPError as failure:status,raw=failure.code,failure.read()
    f.check('Source bytes are outside the public static MF route',[status,raw!=(project/first['path']).read_bytes()],[404,True])
    # Exercise the real download/fork implementation through the authenticated API.
    import build_page
    original_call=build_page.call
    def source_call(operation,params):
        return f.request('/api/pages/invoke',{'asset_path':'recruitment/api/pages/'+operation,'params':params})['data']
    fork_dir=f.PRIVATE/('fork-'+uuid.uuid4().hex)
    try:
        build_page.call=source_call
        import contextlib,io
        with contextlib.redirect_stdout(io.StringIO()):build_page.fork(owner['assetPath'],fork_dir,name='source-copy-'+uuid.uuid4().hex[:6])
        package=json.loads((fork_dir/'package.json').read_text())
        f.check('Fork creates a new page identity',package['recruitmentPage']['id']!=json.loads((project/'package.json').read_text()).get('recruitmentPage',{}).get('id'),True)
        f.check('Fork recovers authored code exactly',(fork_dir/'src/page.tsx').read_bytes()==(project/'src/page.tsx').read_bytes(),True)
        f.check('Fork keeps the original page binding',f.request('/api/pages/open?asset_path='+owner['assetPath'])['buildId'],owner['id'])
    finally:
        build_page.call=original_call;shutil.rmtree(fork_dir,ignore_errors=True)
    bad={**payload,'version':'source','files':[{'path':'entry.tsx','size':1,'sha256':'a'*64}]}
    f.request('/api/pages/builds',bad,expected=400);f.check('Server rejects uncompiled source uploads',True,True)
    changed={**page,'description':'Contract differs from compiled page.json'}
    invalid,_=upload('owner','contract-mismatch',changed)
    f.request('/api/pages/builds/'+invalid['id']+'/activate',{},expected=400);f.check('Server rejects a contract different from compiled bytes',True,True)
finally:
    for path in set(assets):
        f.sql('DELETE FROM user_pages WHERE asset_path='+f.literal(path))
        query=';'.join('DELETE FROM '+table+' WHERE asset_path='+f.literal(path) for table in ['documents','invocation_bindings','assets','asset_definitions'])
        subprocess.run(['psql',a.semantics_database_url,'-Xq','-v','ON_ERROR_STOP=1','-c',query],check=True,stdout=subprocess.DEVNULL)
    for identifier in created:
        f.sql('DELETE FROM user_page_builds WHERE id='+f.literal(identifier));shutil.rmtree(f.PRIVATE/'page-files'/identifier,ignore_errors=True);shutil.rmtree(f.PRIVATE/'page-files/.sources'/identifier,ignore_errors=True)
print(json.dumps({'checks':f.CHECKS}))
