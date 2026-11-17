"""Real SQL, metadata and ownership checks using isolated fixture accounts."""
import argparse
import json
from decimal import Decimal
from pathlib import Path
import subprocess
import urllib.error
import urllib.request
import uuid
import fixture as f

parser=argparse.ArgumentParser()
for name in ['database-url','semantics-database-url','api-origin','fixture-directory']:
    parser.add_argument('--'+name,required=True)
args=parser.parse_args()
f.DB=args.database_url;f.ORIGIN=args.api_origin;f.PRIVATE=Path(args.fixture_directory);f.BINDINGS=f.PRIVATE/'bindings.json'
assert args.semantics_database_url.rsplit('/',1)[-1].startswith('ats_domain_')

def request(path,body=None,role='owner',expected=200):
    headers={'Content-Type':'application/json','Origin':f.ORIGIN}
    if role is not None:headers['Cookie']='ats-session='+f.bindings()['people'][role]['session']
    req=urllib.request.Request(f.ORIGIN+path,data=None if body is None else json.dumps(body).encode(),headers=headers)
    try:
        with urllib.request.urlopen(req,timeout=15) as response:status,raw=response.status,response.read()
    except urllib.error.HTTPError as error:status,raw=error.code,error.read()
    value=json.loads(raw,parse_float=Decimal) if raw else None
    if status!=expected:raise AssertionError(f'{path}: expected {expected}, got {status}: '+raw.decode()[:300])
    return value

def query(sql,role='owner',expected=200):return request('/api/sql/query',{'sql':sql},role,expected)
def paths(role):return [a['asset_path'] for a in request('/api/semantics/catalog',role=role)['assets']]
def semantics_sql(sql):
    result=subprocess.run(['psql',args.semantics_database_url,'-XAtq','-v','ON_ERROR_STOP=1'],input=sql,text=True,capture_output=True,check=True)
    return result.stdout.strip()

created=[];owned=None;error=None
try:
    owned=f.Fixture('asset-preview')
    people=f.bindings()['people'];slug='asset_probe_'+uuid.uuid4().hex[:10]
    request('/api/semantics/catalog',role=None,expected=401)
    f.check('Browser catalog requires authentication',True,True)
    f.check('Official table is discoverable','recruitment/tables/jobs' in paths('owner'),True)
    definition={'name':slug,'description':'Disposable personal analytics source','columns':[
        {'name':'job_id','type':'uuid','nullable':False,'description':'Recruitment job to join'},
        {'name':'amount','type':'numeric','nullable':False,'description':'Exact decimal amount'},
        {'name':'large_id','type':'bigint'}, {'name':'note','type':'text'}],
        'rows':[{'job_id':owned.data['jobId'],'amount':'12345678901234567890.123456789','large_id':'9223372036854775807','note':None}]}
    saved=request('/api/user-tables',definition,expected=201);created.append(saved)
    path=saved['assetPath'];identifier=saved['id']
    f.check('Creation registers content without a restart',saved['status'],'ready')
    f.check('Namespace uses authenticated stable identity',path,f"users/{people['owner']['id']}/tables/{slug}")
    f.check('Owner sees the new runtime asset',path in paths('owner'),True)
    f.check('Another account cannot discover its definition',path in paths('unrelated'),False)
    catalog=request('/api/semantics/catalog')['assets'];asset=next(a for a in catalog if a['asset_path']==path)
    f.check('Schema has independently typed columns',[c['type'] for c in asset['columns']],['uuid','numeric','bigint','text'])
    f.check('Runtime metadata is persisted outside the release',semantics_sql('SELECT origin FROM asset_definitions WHERE asset_path='+f.literal(path)),'runtime')
    semantics_sql("UPDATE asset_definitions SET owner_issuer='https://another-issuer.example.test' WHERE asset_path="+f.literal(path))
    f.check('Stored ownership includes the identity issuer',path in paths('owner'),False)
    semantics_sql('UPDATE asset_definitions SET owner_issuer='+f.literal(f.ORIGIN)+' WHERE asset_path='+f.literal(path))
    result=query('SELECT amount,large_id,note FROM "'+path+'"')
    f.check('Preview endpoint returns all declared SQL columns',[c['name'] for c in result['columns']],['amount','large_id','note'])
    f.check('Exact decimal survives the shared query API',str(result['rows'][0][0]),'12345678901234567890.123456789')
    f.check('Int64 survives the shared query API',result['rows'][0][1],9223372036854775807)
    f.check('NULL is preserved',result['rows'][0][2],None)
    query('SELECT * FROM "'+path+'"','unrelated',400)
    f.check('Foreign semantic path cannot be queried',True,True)
    request('/api/user-tables/'+identifier+'/rows',{'rows':[]},'unrelated',404)
    f.check('Another account cannot append to the physical table',True,True)
    f.check('Owner can list its table',identifier in [r['id'] for r in request('/api/user-tables')['tables']],True)
    f.check('Another account cannot list its table',identifier in [r['id'] for r in request('/api/user-tables',role='unrelated')['tables']],False)
    other=request('/api/user-tables',{**definition,'rows':[]},'unrelated',201);created.append(other)
    f.check('Same table name in another account has a different identity',other['assetPath']!=path,True)
    empty=query('SELECT * FROM "'+other['assetPath']+'"','unrelated')
    f.check('Empty previews retain the complete schema',len(empty['columns']),4)
    f.check('Empty preview is an actual empty result',empty['rows'],[])
    joined=query('SELECT j.title,count(*) AS n FROM "'+path+'" u JOIN "recruitment/tables/jobs" j ON j.id=u.job_id GROUP BY j.title')
    f.check('Personal data joins online data through run_sql',joined['rows'],[[owned.data['marker'],1]])
    physical=asset['invocation']['schema']+'.'+asset['invocation']['table']
    f.check('Owner has a dedicated PostgreSQL schema',asset['invocation']['schema'],'u_'+people['owner']['id'].replace('-',''))
    f.check('Physical table retains its user-defined name',asset['invocation']['table'],slug)
    denied=f.sql("BEGIN; SELECT set_config('ats.actor',"+f.literal(people['unrelated']['id'])+",true); SET LOCAL ROLE ats_sql_reader; SELECT count(*) FROM "+physical+'; ROLLBACK;').splitlines()
    f.check('Database row policy independently denies another actor',denied[-1],'0')
    request('/api/user-tables/'+identifier+'/rows',{'rows':[{'unknown_column':'bad'}]},expected=400)
    request('/api/user-tables/'+identifier+'/rows',{'rows':[{'job_id':owned.data['jobId'],'amount':'not numeric'}]},expected=400)
    f.check('Invalid imports fail without partial rows',query('SELECT count(*) FROM "'+path+'"')['rows'],[[1]])
    f.check('A valid append commits through the owner API',request('/api/user-tables/'+identifier+'/rows',{'rows':[{'job_id':owned.data['jobId'],'amount':'2.5'}]})['insertedRows'],1)
    request('/api/user-tables',definition,expected=409)
    request('/api/user-tables',{**definition,'name':'invalid";drop'},expected=400)
    f.check('Unsafe declarations and conflicting names are rejected',True,True)
    request('/api/user-tables/'+other['id']+'/rows',{'rows':[{'job_id':owned.data['jobId'],'amount':'1'}]},'unrelated')
    f.check('Second account can query its own imported row',query('SELECT count(*) FROM "'+other['assetPath']+'"','unrelated')['rows'],[[1]])
    # Corrupt only our isolated registry row to simulate a public-table binding.
    # Every write must fail before reaching the physical system relation.
    original_schema=asset['invocation']['schema']
    before_system=f.sql('SELECT count(*) FROM jobs')
    try:
        f.sql("UPDATE user_tables SET physical_schema='public',physical_table='jobs' WHERE id="+f.literal(identifier))
        request('/api/user-tables/'+identifier+'/rows',{'rows':[]},expected=403)
        f.check('Generic append rejects a system physical binding',True,True)
        request('/api/user-tables/imports/'+identifier+'/batches',{'index':0,'rows':[]},expected=403)
        f.check('Import batches reject a system physical binding',True,True)
        f.sql("UPDATE user_tables SET importing=true,import_key=gen_random_uuid() WHERE id="+f.literal(identifier))
        request('/api/user-tables/imports/'+identifier+'/complete',{},expected=403)
        f.check('Import completion rejects a system physical binding',True,True)
        request('/api/user-tables/imports/'+identifier+'/cancel',{},expected=403)
        f.check('Import cancellation cannot drop a system table',True,True)
    finally:
        f.sql('UPDATE user_tables SET physical_schema='+f.literal(original_schema)+',physical_table='+f.literal(slug)+',importing=false,import_key=NULL WHERE id='+f.literal(identifier))
    f.check('Rejected generic writes preserve the system table',f.sql('SELECT count(*) FROM jobs'),before_system)
    try:
        f.sql("UPDATE user_tables SET asset_path='recruitment/tables/jobs' WHERE id="+f.literal(identifier))
        request('/api/user-tables/'+identifier+'/rows',{'rows':[]},expected=403)
        f.check('Generic writes reject a public semantic path',True,True)
    finally:
        f.sql('UPDATE user_tables SET asset_path='+f.literal(path)+' WHERE id='+f.literal(identifier))
    # Existing job visibility still applies when personal data is involved.
    f.check('Foreign job rows stay filtered in a personal JOIN',query('SELECT count(*) FROM "'+other['assetPath']+'" u JOIN "recruitment/tables/jobs" j ON j.id=u.job_id','unrelated')['rows'],[[0]])
except Exception as failure:
    error=str(failure)
finally:
    try:
        for item in reversed(created):
            path=item['assetPath'];identifier=item['id']
            semantics_sql('DELETE FROM invocation_bindings WHERE asset_path='+f.literal(path)+'; DELETE FROM assets WHERE asset_path='+f.literal(path)+'; DELETE FROM asset_definitions WHERE asset_path='+f.literal(path)+';')
            location=f.sql("SELECT physical_schema||'.'||physical_table FROM user_tables WHERE id="+f.literal(identifier))
            f.sql('DROP TABLE IF EXISTS '+location+'; DELETE FROM user_tables WHERE id='+f.literal(identifier)+';')
            f.check('Owned runtime asset removed',semantics_sql('SELECT count(*) FROM asset_definitions WHERE asset_path='+f.literal(path)),'0')
        if owned:owned.cleanup()
    except Exception as cleanup_error:error=(error+'; ' if error else '')+str(cleanup_error)
print(json.dumps({'checks':f.CHECKS,**({'error':error} if error else {})},default=str))
raise SystemExit(1 if error else 0)
