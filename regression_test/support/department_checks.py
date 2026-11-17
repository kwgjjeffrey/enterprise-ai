"""Isolated real-API department fixtures. No private credentials in evidence."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import subprocess
import uuid
import fixture as f

p=argparse.ArgumentParser()
p.add_argument('--database-url',required=True);p.add_argument('--api-origin',required=True);p.add_argument('--fixture-directory',required=True)
a=p.parse_args();f.DB=a.database_url;f.ORIGIN=a.api_origin;f.PRIVATE=Path(a.fixture_directory);f.BINDINGS=f.PRIVATE/'bindings.json'
assert f.DB.rsplit('/',1)[-1].startswith('ats_domain_')
marker='Department regression '+uuid.uuid4().hex[:8]
owned=[];jobs=[]
def config():return f.request('/api/config/departments')
def save(name,parent=None,id=None,revision=None,expected=200):
    value=f.request('/api/config/departments',{'id':id,'name':name,'parentId':parent,'expectedRevision':config()['revision'] if revision is None else revision},'PUT',expected=expected)
    if expected==200 and id is None:owned.append(value['id'])
    return value
def delete(id,expected=200):return f.request('/api/config/departments/'+id,{'expectedRevision':config()['revision']},'DELETE',expected=expected)
def job(department,**extra):
    value=f.request('/api/jobs',{'title':marker,'status':'open','departmentId':department,**extra},expected=201);jobs.append(value['id']);return value
def get(id):return f.request('/api/jobs/'+id)
def members(id):return {j['id'] for j in f.request('/api/jobs?departmentId='+id)}
def sql(statement):return f.sql(statement)
try:
    root=save(marker)['id'];child=save('Platform',root)['id'];leaf=save('Search',child)['id'];other=save(marker+' near-name')['id'];twin=save('Search',other)['id']
    j=job(leaf,collaboratorIds=[f.bindings()['people']['collaborator']['id']]);j2=job(twin);unassigned=job(None)
    f.check('Ancestor filter includes grandchild',j['id'] in members(root),True)
    f.check('Leaf filter includes exact node',j['id'] in members(leaf),True)
    f.check('Same display name in another branch is not matched',j2['id'] in members(root),False)
    f.check('Unassigned jobs excluded',unassigned['id'] in members(root),False)
    f.check('Materialized root-to-self IDs',j['departmentRef']['fullPath'],[root,child,leaf])
    f.request('/api/jobs',{'title':marker,'status':'draft','departmentId':str(uuid.uuid4())},expected=400)
    save('Search',root,id=leaf)
    f.check('Move repairs persisted job path immediately',get(j['id'])['departmentRef']['fullPath'],[root,leaf])
    save('Renamed',root,id=leaf)
    f.check('Rename repairs legacy display and JSONB snapshot',[get(j['id'])['department'],get(j['id'])['departmentRef']['name']],['Renamed','Renamed'])
    f.check('Stable ID survives rename',get(j['id'])['departmentId'],leaf)
    save('Invalid',leaf,id=root,expected=400)
    save('renamed',root,expected=400)
    delete(root,409);delete(leaf,409)
    stale=config()['revision'];save(marker+' moved',id=other)
    save('Stale overwrite',id=other,revision=stale,expected=409)
    old=get(j['id']);f.request('/api/jobs/'+j['id'],{**old,'departmentId':leaf,'departmentRef':{'fullPath':['forged']}},'PUT')
    f.check('Client cannot forge ancestry',get(j['id'])['departmentRef']['fullPath'],[root,leaf])
    # Old clients may still send an exact unambiguous migrated display name.
    legacy=f.request('/api/jobs',{'title':marker,'status':'draft','department':'Renamed'},expected=201);jobs.append(legacy['id'])
    f.check('Legacy name resolves to stable ID',legacy['departmentId'],leaf)
    f.request('/api/jobs',{'title':marker,'status':'draft','department':'Unknown '+marker},expected=400)
    # Concurrent snapshot writes and hierarchy mutation must agree at commit.
    for i in range(4):
        current=get(j['id']);parent=other if i%2==0 else root
        with ThreadPoolExecutor(max_workers=2) as executor:
            writes=[executor.submit(save,'Renamed',parent,leaf),executor.submit(f.request,'/api/jobs/'+j['id'],current,'PUT')]
            for task in writes:task.result()
        node=next(n for n in config()['nodes'] if n['id']==leaf)
        f.check('Concurrent job/config writes retain current path '+str(i),get(j['id'])['departmentRef']['fullPath'],node['fullPath'])
    f.check('Job owner retained',get(j['id'])['ownerId'],j['ownerId'])
    f.check('Job collaborators retained',get(j['id'])['collaboratorIds'],j['collaboratorIds'])
    f.check('Collaborator retains scoped visibility',f.request('/api/jobs/'+j['id'],role='collaborator')['id'],j['id'])
    # Representative data lives only inside this rolled-back transaction.
    plan_sql="""BEGIN;
INSERT INTO jobs(title,status,owner_id,department_ref)
SELECT 'index fixture','open',%s::uuid,jsonb_build_object('id',%s,'name','Same name','fullPath',jsonb_build_array(CASE WHEN i<=100 THEN %s ELSE %s END,%s)) FROM generate_series(1,50000) i;
ANALYZE jobs;
EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) SELECT * FROM jobs WHERE (department_ref->'fullPath') @> %s::jsonb AND (owner_id=%s::uuid OR hiring_manager_id=%s::uuid OR %s::uuid=ANY(collaborator_ids)) ORDER BY created_at DESC,id;
ROLLBACK;""" % tuple(f.literal(x) for x in [j['ownerId'],leaf,root,other,leaf,json.dumps([root]),j['ownerId'],j['ownerId'],j['ownerId']])
    raw=sql(plan_sql);plan=json.loads(raw[raw.index('['):raw.rindex(']')+1])[0]
    text=json.dumps(plan)
    f.check('Planner uses actual GIN expression index','jobs_department_full_path' in text,True)
    f.check('No recursive query nodes','Recursive' in text,False)
    f.check('Index predicate is JSONB containment','@>' in text,True)
    out=Path(a.fixture_directory)/'department-explain.json';out.write_text(json.dumps(plan,indent=2)+'\n')
    # Verify the real migration independently with representative historical text.
    migration_db='ats_domain_department_migration_'+uuid.uuid4().hex[:8]
    subprocess.run(['createdb',migration_db],check=True,capture_output=True)
    try:
        root_path=Path(__file__).resolve().parents[2]
        bootstrap=(root_path/'server/migrations/0003_jobs.sql').read_text()+"\nCREATE TABLE workspace_settings(key text PRIMARY KEY,value jsonb NOT NULL,updated_at timestamptz DEFAULT now()); ALTER TABLE jobs ADD owner_id uuid,ADD hiring_manager_id uuid,ADD collaborator_ids uuid[] DEFAULT '{}'; INSERT INTO jobs(title,department) VALUES('a','Engineering'),('b',' Engineering '),('c','Engineer'),('d',''); CREATE SCHEMA ats_visible; CREATE VIEW ats_visible.jobs AS SELECT * FROM jobs;\n"
        command=subprocess.run(['psql',migration_db,'-XAtq','-v','ON_ERROR_STOP=1'],input=bootstrap+(root_path/'server/migrations/0030_departments.sql').read_text()+"SELECT jsonb_build_object('nodes',(SELECT jsonb_array_length(value->'nodes') FROM workspace_settings WHERE key='departments'),'assigned',(SELECT count(*) FROM jobs WHERE department_ref IS NOT NULL),'same',(SELECT count(DISTINCT department_ref->>'id') FROM jobs WHERE department='Engineering'));",text=True,capture_output=True,check=True)
        f.check('Historical names migrate exactly; blanks remain unassigned',json.loads(command.stdout.strip().splitlines()[-1]),{'nodes':2,'assigned':3,'same':1})
    finally:subprocess.run(['dropdb',migration_db],check=True,capture_output=True)
    print(json.dumps({'checks':f.CHECKS,'explainFile':str(out)}))
except Exception as error:
    print(json.dumps({'checks':f.CHECKS,'error':str(error)}));raise SystemExit(1)
finally:
    for id in jobs:sql('DELETE FROM jobs WHERE id='+f.literal(id))
    # Use stored ancestry only to order cleanup, then normal deletion API.
    for node in sorted((n for n in config()['nodes'] if n['id'] in owned),key=lambda n:len(n['fullPath']),reverse=True):delete(node['id'])
