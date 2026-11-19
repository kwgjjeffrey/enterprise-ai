"""Run as the deployment administrator after migration 0028, before final acceptance.

Update only known owned runtime definitions. Semantics rebuilds projections from
the canonical store on its next restart. No user data or logical address changes.
"""
import base64,json,re,subprocess,uuid

def sql(database,statement):
    return subprocess.run(['runuser','-u','postgres','--','psql',database,'-XAtq','-v','ON_ERROR_STOP=1'],input=statement,text=True,capture_output=True,check=True).stdout.strip()
def literal(value):return "'"+str(value).replace("'","''")+"'"

tables=json.loads(sql('recruitment',"SELECT COALESCE(json_agg(json_build_object('id',id,'owner',owner_id,'path',asset_path,'schema',physical_schema,'table',physical_table)),'[]') FROM user_tables WHERE NOT importing AND pending_source IS NULL"))
changes=[];verified=[]
for table in tables:
    identifier=uuid.UUID(table['id']);owner=table['owner']
    assert re.fullmatch(r'[a-z0-9][a-z0-9._-]{0,47}',owner)
    try: legacy=uuid.UUID(owner).hex
    except ValueError: legacy=None
    assert table['schema']=='u_'+(legacy or owner)
    assert table['path']==f"users/{owner}/tables/{table['table']}"
    rows=sql('semantics',"SELECT source FROM asset_definitions WHERE origin='runtime' AND owner_subject="+literal(owner)+" AND asset_path="+literal(table['path']))
    if not rows:raise RuntimeError('Ready table is missing its canonical semantic definition: '+table['path'])
    document=json.loads(rows);binding=document['invocation']
    assert document['type']=='table' and binding['kind']=='sql' and binding['target']==binding['source']=='recruitment'
    if (binding['schema'],binding['table'])!=(table['schema'],table['table']):
        assert (binding['schema'],binding['table'])==('user_data','t_'+identifier.hex)
        binding.update(schema=table['schema'],table=table['table'])
        payload=base64.b64encode(json.dumps(document,ensure_ascii=False).encode()).decode()
        changes.append("UPDATE asset_definitions SET source=convert_from(decode('"+payload+"','base64'),'UTF8'),updated_at=now() WHERE origin='runtime' AND owner_subject="+literal(owner)+" AND asset_path="+literal(table['path'])+';')
    verified.append(identifier)
if changes:sql('semantics',"BEGIN; SELECT pg_advisory_xact_lock(8439217);"+''.join(changes)+'COMMIT;')
removed=0
for identifier in verified:
    name='t_'+identifier.hex
    kind=sql('recruitment',"SELECT c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='user_data' AND c.relname="+literal(name))
    if kind=='v':sql('recruitment','DROP VIEW user_data.'+name+';');removed+=1
print(json.dumps({'verifiedTables':len(verified),'repairedDefinitions':len(changes),'removedCompatibilityViews':removed}))
