"""The import scaffold against the isolated real HTTP services; transport is a fixture session."""
import argparse
import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import urllib.request
import urllib.error
import uuid
import fixture as f

parser=argparse.ArgumentParser()
for key in ['database-url','semantics-database-url','api-origin','fixture-directory']:parser.add_argument('--'+key,required=True)
args=parser.parse_args();f.DB=args.database_url;f.ORIGIN=args.api_origin;f.PRIVATE=Path(args.fixture_directory);f.BINDINGS=f.PRIVATE/'bindings.json'
root=Path(__file__).resolve().parents[2]
spec=importlib.util.spec_from_file_location('table_import',root/'skill/recruitment-superpower/builder/table/import_table.py');m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
created=[];error=None
def request(path,body=None,role='owner'):
    req=urllib.request.Request(f.ORIGIN+path,data=None if body is None else json.dumps(body).encode(),headers={'Content-Type':'application/json','Origin':f.ORIGIN,'Cookie':'ats-session='+f.bindings()['people'][role]['session']})
    with urllib.request.urlopen(req,timeout=20) as response:return json.load(response)
def transport(action):
    operation=action['asset_path'].rsplit('/',1)[-1];p=action['params']
    if operation=='namespace':return {'ok':True,'data':request('/api/user-tables/namespace')}
    if operation=='import-begin':
        result=request('/api/user-tables/imports',p);created.append(result)
        repeated=request('/api/user-tables/imports',p)
        f.check('Import beginning is idempotent',repeated['id'],result['id'])
        catalog=request('/api/semantics/catalog')
        f.check('Incomplete import is not registered for consumption',result['assetPath'] in [a['asset_path'] for a in catalog['assets']],False)
    elif operation=='import-batch':
        result=request('/api/user-tables/imports/'+p['id']+'/batches',{'index':p['index'],'rows':p['rows']})
        if p['index']==0:
            replay=request('/api/user-tables/imports/'+p['id']+'/batches',{'index':p['index'],'rows':p['rows']})
            f.check('A repeated batch returns the committed receipt',replay['replayed'],True)
            f.check('A repeated batch does not double the row count',replay['importedRows'],len(p['rows']))
            catalog=request('/api/semantics/catalog')
            f.check('A partially filled import stays out of the SQL catalog',created[-1]['assetPath'] in [a['asset_path'] for a in catalog['assets']],False)
            for label,path,body,role,expected in [
                ('Partial data cannot be queried','/api/sql/query',{'sql':'SELECT count(*) FROM "'+created[-1]['assetPath']+'"'},'owner',400),
                ('Incomplete imports cannot be finalized','/api/user-tables/imports/'+p['id']+'/complete',{},'owner',409),
                ('Changing a committed batch is rejected','/api/user-tables/imports/'+p['id']+'/batches',{'index':0,'rows':[]},'owner',409),
                ('Another account cannot write this import','/api/user-tables/imports/'+p['id']+'/batches',{'index':0,'rows':p['rows']},'unrelated',404)]:
                try:request(path,body,role);actual=200
                except urllib.error.HTTPError as failure:actual=failure.code
                f.check(label,actual,expected)
    else:result=request('/api/user-tables/imports/'+p['id']+'/complete',{})
    return {'ok':True,'data':result}

try:
    m.request=transport
    with tempfile.TemporaryDirectory(prefix='ats-import-case-') as directory:
        path=Path(directory)/'source.csv';path.write_text('Code,Amount\n'+''.join(f'{i:06},12345678901234567890.123456789\n' for i in range(10001)))
        plan=m.inspect_file(path);f.check('File preflight reads all source rows',plan['rowCount'],10001)
        f.check('Leading-zero identifiers stay text',plan['columns'][0]['type'],'text')
        f.check('Exact decimals receive numeric storage',plan['columns'][1]['type'],'numeric')
        result=m.upload_file(path,'import_case_'+uuid.uuid4().hex[:8],receipt=Path(directory)/'receipt.json')
        f.check('More than one browser upload is imported through API batches',result['importedRows'],10001)
        receipt=json.loads(Path(result['receipt']).read_text());f.check('Receipt records acknowledged completion',receipt['status'],'complete')
        f.check('No batch remains ambiguous after success',receipt['inFlight'],None)
        data=request('/api/sql/query',{'sql':'SELECT count(*) FROM "'+result['assetPath']+'"'})
        f.check('Shared SQL endpoint verifies the actual stored row count',data['rows'],[[10001]])
        data=request('/api/sql/query',{'sql':'SELECT code,amount::text FROM "'+result['assetPath']+'" ORDER BY code LIMIT 1'})
        f.check('Imported identifiers and decimals are exact',data['rows'],[['000000','12345678901234567890.123456789']])
        other=request('/api/semantics/catalog',role='unrelated')
        f.check('Another account cannot discover the imported asset',result['assetPath'] in [a['asset_path'] for a in other['assets']],False)
        cancel=request('/api/user-tables/imports',{'name':'import_case_'+uuid.uuid4().hex[:8],'columns':plan['columns'],'importKey':str(uuid.uuid4()),'expectedRows':1,'sourceName':path.name,'sourceSha256':plan['sha256']})
        created.append(cancel)
        cancelled=request('/api/user-tables/imports/'+cancel['id']+'/cancel',{})
        f.check('Owned unfinished data can be discarded',cancelled['status'],'cancelled')
        created.remove(cancel)
        f.check('Discarded imports leave no table registration',cancel['id'] in [t['id'] for t in request('/api/user-tables')['tables']],False)
        try:request('/api/user-tables/imports/'+result['id']+'/cancel',{});actual=200
        except urllib.error.HTTPError as failure:actual=failure.code
        f.check('The unfinished-import action cannot delete ready tables',actual,404)
except Exception as failure:error=str(failure)
finally:
    for table in created:
        try:
            path=table['assetPath'];identifier=str(uuid.UUID(table['id']));assert '/tables/import_case_' in path
            subprocess.run(['psql',args.semantics_database_url,'-XAtq','-v','ON_ERROR_STOP=1'],input='DELETE FROM invocation_bindings WHERE asset_path='+f.literal(path)+'; DELETE FROM assets WHERE asset_path='+f.literal(path)+'; DELETE FROM asset_definitions WHERE asset_path='+f.literal(path)+';',text=True,capture_output=True,check=True)
            location=f.sql("SELECT physical_schema||'.'||physical_table FROM user_tables WHERE id="+f.literal(identifier))
            f.sql('DROP TABLE IF EXISTS '+location+'; DELETE FROM user_tables WHERE id='+f.literal(identifier)+';')
        except Exception as failure:error=(error+'; ' if error else '')+'Cleanup failed: '+str(failure)
print(json.dumps({'checks':f.CHECKS,'error':error}))
raise SystemExit(1 if error else 0)
