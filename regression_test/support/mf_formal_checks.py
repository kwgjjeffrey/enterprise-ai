"""Two authenticated owners publish the same precompiled name/version independently."""
import argparse,base64,json,shutil,subprocess,sys,uuid
from pathlib import Path
import fixture as f

p=argparse.ArgumentParser()
for name in ['database-url','api-origin','fixture-directory','semantics-database-url']:p.add_argument('--'+name,required=True)
p.add_argument('--project',default='/tmp/ats-mf-formal-project');a=p.parse_args()
f.DB=a.database_url;f.ORIGIN=a.api_origin;f.PRIVATE=Path(a.fixture_directory);f.BINDINGS=f.PRIVATE/'bindings.json'
sys.path.insert(0,str(Path(__file__).resolve().parents[2]/'skill/recruitment-superpower/builder/page'))
from page_project import validate_dist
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
        f.sql('DELETE FROM user_page_builds WHERE id='+f.literal(identifier));shutil.rmtree(f.PRIVATE/'page-files'/identifier,ignore_errors=True)
print(json.dumps({'checks':f.CHECKS}))
