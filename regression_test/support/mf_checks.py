"""Verify immutable MF uploads and owner boundaries through real authenticated APIs."""
import argparse,base64,hashlib,json,os,sys,uuid,shutil
from pathlib import Path
import fixture as f
os.environ['RECRUITMENT_HOME']='/tmp/ats-mf-daemon'
sys.path.insert(0,str(Path.home()/'.agents/skills/recruitment-superpower'))
from utils.runtime_client import request
parser=argparse.ArgumentParser()
for name in ['database-url','api-origin','fixture-directory']:parser.add_argument('--'+name,required=True)
args=parser.parse_args();f.DB=args.database_url;f.ORIGIN=args.api_origin;f.PRIVATE=Path(args.fixture_directory);f.BINDINGS=f.PRIVATE/'bindings.json'
created=[];error=None
def call(name,params,expected=200):
    result=request({'operation':'action.function','asset_path':'recruitment/api/pages/'+name,'params':params})
    if result.get('status')!=expected:raise AssertionError(str(result.get('data',result.get('error'))))
    return result['data']
try:
    root=Path('/tmp/ats-mf-built-page/dist');page=json.loads((root/'page.json').read_text());raw=b'export const example = true;'
    mf=b'{}';files=[{'path':name,'size':len(content),'sha256':hashlib.sha256(content).hexdigest()} for name,content in [('remoteEntry.js',raw),('mf-manifest.json',mf)]]
    payload={'name':'probe-'+uuid.uuid4().hex[:12],'version':'v1','page':page,'files':files}
    build=call('begin',payload);created.append(build['id']);f.check('Namespace is derived from the real daemon user',build['assetPath'].startswith('users/'+f.bindings()['people']['owner']['id']+'/pages/'),True)
    f.check('Identical begin is idempotent',call('begin',payload)['id'],build['id'])
    changed={**payload,'files':[{**files[0],'sha256':'a'*64},files[1]]};call('begin',changed,409);f.check('Immutable version rejects changed files',True,True)
    traversal={**payload,'version':'v2','files':[{**files[0],'path':'../escape.js'},files[1]]};call('begin',traversal,400);f.check('Upload rejects path traversal',True,True)
    call('activate',{'id':build['id']},400);f.check('Missing files cannot activate',True,True)
    chunk={'id':build['id'],'path':'remoteEntry.js','offset':0,'content':base64.b64encode(raw).decode()};call('upload',chunk);call('upload',chunk);f.check('Identical chunks can be repeated',True,True)
    call('upload',{**chunk,'content':base64.b64encode(b'x'*len(raw)).decode()},409);f.check('Conflicting repeated chunks are rejected',True,True)
    f.request('/api/pages/builds/'+build['id']+'/files',{k:v for k,v in chunk.items() if k!='id'},role='unrelated',expected=404);f.check('Another account cannot upload to this build',True,True)
    call('upload',{'id':build['id'],'path':'mf-manifest.json','offset':0,'content':base64.b64encode(mf).decode()});call('activate',{'id':build['id']},400);f.check('Invalid MF manifest cannot activate',True,True)
    builds=call('list',{})['builds'];versions={b['version']:b['id'] for b in builds if b['name']=='talent-explorer'}
    current=json.loads(Path('/tmp/ats-mf-local-publication.json').read_text())['version']
    for version in ['trial-1',current]:
        active=call('activate',{'id':versions[version]});opened=f.request('/api/pages/open?asset_path='+active['assetPath']);f.check('Activation/rollback selects '+version,opened['buildId'],versions[version])
finally:
    for identifier in created:
        f.sql('DELETE FROM user_page_builds WHERE id='+f.literal(identifier));shutil.rmtree(Path('/tmp/ats-mf-regression/page-files')/identifier,ignore_errors=True)
print(json.dumps({'checks':f.CHECKS,'error':error}));raise SystemExit(0)
