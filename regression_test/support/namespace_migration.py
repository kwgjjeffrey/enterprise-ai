"""Verify storage migration on an owned disposable database containing old data."""
import argparse,json,subprocess,uuid
from pathlib import Path
import fixture as f
parser=argparse.ArgumentParser();parser.add_argument('--database-url',required=True);args=parser.parse_args()
name='ats_domain_namespace_'+uuid.uuid4().hex[:12];url=args.database_url.rsplit('/',1)[0]+'/'+name
root=Path(__file__).resolve().parents[2];created=False;error=None
def sql(statement):
    return subprocess.run(['psql',url,'-XAtq','-v','ON_ERROR_STOP=1'],input=statement,text=True,capture_output=True,check=True).stdout.strip()
try:
    subprocess.run(['createdb','--maintenance-db='+args.database_url,name],check=True,capture_output=True);created=True
    owners=[uuid.uuid4(),uuid.uuid4()];tables=[uuid.uuid4(),uuid.uuid4()]
    setup='CREATE TABLE auth_users(id uuid PRIMARY KEY);'+(root/'server/migrations/0026_user_tables.sql').read_text()
    for owner,table in zip(owners,tables):
        old='user_data.t_'+table.hex
        source=json.dumps({'type':'table','invocation':{'schema':'user_data','table':'t_'+table.hex}})
        setup+=f"INSERT INTO auth_users VALUES('{owner}'); CREATE TABLE {old}(value numeric); INSERT INTO {old} VALUES(12345678901234567890.123456789); ALTER TABLE {old} ENABLE ROW LEVEL SECURITY; ALTER TABLE {old} FORCE ROW LEVEL SECURITY; CREATE POLICY own ON {old} USING(current_setting('ats.actor',true)='{owner}'); GRANT SELECT ON {old} TO ats_sql_reader; INSERT INTO user_tables(id,owner_id,name,asset_path,pending_source) VALUES('{table}','{owner}','orders','users/{owner}/tables/orders',{f.literal(source)});"
    sql(setup)
    sql('BEGIN;'+(root/'server/migrations/0028_user_data_namespaces.sql').read_text()+'COMMIT;')
    f.check('Same table name occupies two separate user schemas',sql("SELECT count(DISTINCT physical_schema) FROM user_tables WHERE physical_table='orders'"),'2')
    for owner,table in zip(owners,tables):
        schema='u_'+owner.hex
        f.check('Migration preserves exact existing data',sql('SELECT value::text FROM '+schema+'.orders'),'12345678901234567890.123456789')
        f.check('Table identity and logical address survive migration',sql(f"SELECT asset_path FROM user_tables WHERE id='{table}'"),f'users/{owner}/tables/orders')
        f.check('Pending complete definition follows the new schema',sql(f"SELECT pending_source::jsonb#>>'{{invocation,schema}}' FROM user_tables WHERE id='{table}'"),schema)
        denied=sql(f"BEGIN; SELECT set_config('ats.actor','{uuid.uuid4()}',true); SET LOCAL ROLE ats_sql_reader; SELECT count(*) FROM user_data.t_{table.hex}; ROLLBACK;").splitlines()
        f.check('Compatibility view preserves forced owner security',denied[-1],'0')
except Exception as failure:error=str(failure)
finally:
    if created:
        try:subprocess.run(['dropdb','--maintenance-db='+args.database_url,name],check=True,capture_output=True)
        except Exception as failure:error=(error+'; ' if error else '')+'Cleanup failed: '+str(failure)
print(json.dumps({'checks':f.CHECKS,'error':error}));raise SystemExit(1 if error else 0)
