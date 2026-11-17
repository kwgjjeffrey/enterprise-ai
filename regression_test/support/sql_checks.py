"""Real, isolated semantic SQL acceptance; no personal credentials or shared data."""
import argparse
from decimal import Decimal
import json
from pathlib import Path
import urllib.error
import urllib.request
import fixture as f

parser=argparse.ArgumentParser()
parser.add_argument('--database-url',required=True)
parser.add_argument('--api-origin',required=True)
parser.add_argument('--fixture-directory',required=True)
args=parser.parse_args()
f.DB=args.database_url;f.ORIGIN=args.api_origin;f.PRIVATE=Path(args.fixture_directory);f.BINDINGS=f.PRIVATE/'bindings.json'

def query(sql, role='owner', expected=200):
    headers={'Content-Type':'application/json','Origin':f.ORIGIN}
    if role is not None:headers['Cookie']='ats-session='+f.bindings()['people'][role]['session']
    request=urllib.request.Request(f.ORIGIN+'/api/sql/query',data=json.dumps({'query':sql}).encode(),headers=headers)
    try:
        with urllib.request.urlopen(request,timeout=12) as response:status,raw=response.status,response.read()
    except urllib.error.HTTPError as error:status,raw=error.code,error.read()
    if status!=expected:raise AssertionError(f'SQL returned {status}, expected {expected}: '+raw.decode()[:300])
    return json.loads(raw,parse_float=Decimal)

def application_history(owned):
    stage='"recruitment/tables/application_stage_changes"'
    status='"recruitment/tables/application_status_changes"'
    where=' WHERE application_id='+f.literal(owned.app)
    stages='SELECT from_stage,to_stage FROM '+stage+where+' ORDER BY id'
    statuses='SELECT from_status,to_status,archive_reasons FROM '+status+where+' ORDER BY id'
    f.check('New Application initial stage is queryable',query(stages)['rows'],[[None,'screening']])
    for previous,next_stage in [('screening','interview'),('interview','offer'),('offer','interview')]:
        f.request(owned.path+'/stage',{'stage':next_stage,'expectedStage':previous},'PATCH')
    f.request(owned.path+'/stage',{'stage':'interview','expectedStage':'interview'},'PATCH')
    expected_stages=[[None,'screening'],['screening','interview'],['interview','offer'],['offer','interview']]
    f.check('Stage history retains transitions, re-entry and retry deduplication',query(stages)['rows'],expected_stages)
    f.check('Stage-entry reports distinguish applications from transitions',query(
        'SELECT count(*),count(DISTINCT application_id) FROM '+stage+where+" AND to_stage='interview' AND changed_at>=CURRENT_TIMESTAMP-INTERVAL '1 day' AND changed_at<CURRENT_TIMESTAMP+INTERVAL '1 day'")['rows'],[[2,1]])
    f.check('Historical interview entry survives a later current-stage change',query(
        'SELECT count(DISTINCT h.application_id) FROM '+stage+' h JOIN "recruitment/tables/applications" a ON a.id=h.application_id WHERE a.id='+f.literal(owned.app)+" AND h.to_stage='offer' AND a.stage='interview'")['rows'],[[1]])
    current=f.request(owned.path)
    for next_status,reasons in [('archived',['Rejected']),('archived',['Candidate withdrew']),('active',[])]:
        current=f.request(owned.path+'/status',{'status':next_status,'archiveReasons':reasons,
            'expectedStatus':current['status'],'expectedUpdatedAt':current['updatedAt']},'PATCH')
    expected_statuses=[['active','archived',['Rejected']],['archived','archived',['Candidate withdrew']],['archived','active',[]]]
    f.check('Archive, reason edit and restore retain their distinct facts',query(statuses)['rows'],expected_statuses)
    for role in ['owner','collaborator','unrelated']:
        for table,expected in [(stage,4),(status,3)]:
            f.check(role+' history visibility for '+table,query('SELECT count(*) FROM '+table+where,role)['rows'],[[0 if role=='unrelated' else expected]])
    task=f.request('/api/evaluation-tasks',{'applicationId':owned.app,'assigneeIds':[f.bindings()['people']['evaluator']['id']]})
    for table,expected in [(stage,4),(status,3)]:
        f.check('Assignment grants history visibility for '+table,query('SELECT count(*) FROM '+table+where,'evaluator')['rows'],[[expected]])
    f.request('/api/evaluation-tasks/'+task['id']+'/withdraw',{'expectedAssigneeId':f.bindings()['people']['evaluator']['id']})
    for table in [stage,status]:
        f.check('Assignment withdrawal revokes history visibility for '+table,query('WITH history AS (SELECT * FROM '+table+where+') SELECT count(*) FROM history','evaluator')['rows'],[[0]])
    for table in ['application_stage_changes','application_status_changes']:
        f.check('Reader cannot bypass visibility through physical '+table,
            f.sql("SELECT has_table_privilege('ats_sql_reader','public."+table+"','SELECT')"),'f')
        f.check('Reader has the protected '+table+' view grant',
            f.sql("SELECT has_table_privilege('ats_sql_reader','ats_visible."+table+"','SELECT')"),'t')
        f.check('Missing actor returns no '+table+' history',
            f.sql('BEGIN; SET LOCAL ROLE ats_sql_reader; SELECT count(*) FROM ats_visible.'+table+'; ROLLBACK;'),'0')
        for prefix in ['public.','ats_visible.','']:
            query('SELECT * FROM '+prefix+table,expected=400)

owned=None;hidden=False;failure=None
try:
    owned=f.Fixture('semantic-sql')
    job=owned.data['jobId'];app=owned.app
    scoped='SELECT count(*) AS n FROM "recruitment/tables/jobs" WHERE id=\''+job+"'"
    f.check('A result column cannot shadow the output wrapper',query('SELECT 1 AS result, 2 AS __ats_sql_result')['rows'],[[1,2]])
    f.check('SQL executes as the restricted database role',query('SELECT CURRENT_USER AS role')['rows'][0][0],'ats_sql_reader')
    f.check('Anonymous SQL requires authentication',query('SELECT 1',role=None,expected=401)['message'],'Sign in to continue.')
    for role,n in [('owner',1),('collaborator',1),('unrelated',0),('owner',1),('unrelated',0)]:
        f.check('Transaction actor remains isolated for '+role,query(scoped,role)['rows'][0][0],n)
    scalar=query('SELECT 9223372036854775807::bigint AS n, 12345678901234567890.123456789::numeric AS amount, NULL::bigint AS absent')
    f.check('Int64 retains precision',scalar['rows'][0][0],9223372036854775807)
    f.check('Decimal retains precision',str(scalar['rows'][0][1]),'12345678901234567890.123456789')
    f.check('NULL retains absence',scalar['rows'][0][2],None)
    duplicate=query('SELECT id AS repeated,title AS repeated FROM "recruitment/tables/jobs" WHERE id=\''+job+"'")
    f.check('Duplicate column names are preserved',[c['name'] for c in duplicate['columns']],['repeated','repeated'])
    f.check('Duplicate columns retain their distinct values',duplicate['rows'][0],[job,owned.data['marker']])
    empty=query('SELECT id,title FROM "recruitment/tables/jobs" WHERE false')
    f.check('Empty results retain columns',[c['name'] for c in empty['columns']],['id','title'])
    f.check('Empty results contain no invented rows',empty['rows'],[])
    f.sql("ALTER TABLE public.talents ADD COLUMN sql_probe_hidden text NOT NULL DEFAULT 'private'");hidden=True
    f.check('Star only exposes semantic columns','sql_probe_hidden' in [c['name'] for c in query('SELECT * FROM "recruitment/tables/talent" LIMIT 0')['columns']],False)
    query('SELECT sql_probe_hidden FROM "recruitment/tables/talent"',expected=400)
    f.check('A real undeclared database column is denied',True,True)
    for sql in ['SELECT * FROM public.jobs','SELECT * FROM ats_visible.jobs','SELECT * FROM jobs','SELECT * FROM auth_users','WITH x AS (SELECT * FROM later), later AS (SELECT 1) SELECT * FROM x','SELECT 1 UNION ALL SELECT 2 INTO stolen',"SELECT set_config('ats.actor','forged',true)","SELECT pg_read_file('/etc/passwd')",'SELECT 1; SELECT 2','WITH gone AS (DELETE FROM "recruitment/tables/jobs" RETURNING *) SELECT * FROM gone','SELECT * FROM "recruitment/tables/jobs" FOR UPDATE']:
        query(sql,expected=400)
    f.check('Physical names, actor spoofing and unsafe statements are rejected',True,True)
    joins=[
        'WITH j AS (SELECT * FROM "recruitment/tables/jobs") SELECT count(*) FROM j JOIN "recruitment/tables/applications" a ON a.job_id=j.id WHERE j.id=\''+job+"'",
        'WITH "recruitment/tables/jobs" AS (SELECT * FROM "recruitment/tables/jobs") SELECT count(*) FROM "recruitment/tables/jobs" WHERE id=\''+job+"'",
        'SELECT count(*) FROM (SELECT id FROM "recruitment/tables/jobs" WHERE id=\''+job+"') nested",
        'SELECT count(*) FROM (SELECT id FROM "recruitment/tables/jobs" WHERE id=\''+job+'\' UNION ALL SELECT id FROM "recruitment/tables/jobs" WHERE false) combined',
    ]
    for sql in joins:
        f.check('Owner can read compound query',query(sql)['rows'][0][0],1)
        f.check('Unrelated account cannot read compound query',query(sql,'unrelated')['rows'][0][0],0)
    window=query('SELECT row_number() OVER (ORDER BY id) AS n FROM "recruitment/tables/jobs" WHERE id=\''+job+"'")
    f.check('Window functions use the same execution path',window['rows'],[[1]])
    truncated=query('SELECT a.id FROM "recruitment/tables/talent" a CROSS JOIN "recruitment/tables/talent" b CROSS JOIN "recruitment/tables/talent" c LIMIT 201')
    # The isolated database may only have one Talent. A constant VALUES source is deterministic.
    if not truncated['truncated']:
        values=','.join('(1)' for _ in range(201))
        truncated=query('SELECT * FROM (VALUES '+values+') AS numbers(n)')
    f.check('Result limit is explicit',[truncated['rowCount'],truncated['truncated'],truncated['limit']],[200,True,200])
    f.check('Query role is neither superuser nor BYPASSRLS',f.sql("SELECT rolsuper::text||','||rolbypassrls::text FROM pg_roles WHERE rolname='ats_sql_reader'"),'false,false')
    application_history(owned)
    # Native domain access case covers every new domain and assignment revocation.
    f.access(owned)
except Exception as error:
    failure=str(error)
finally:
    if hidden:f.sql('ALTER TABLE public.talents DROP COLUMN sql_probe_hidden')
    if owned:owned.cleanup()

print(json.dumps({'checks':f.CHECKS,**({'error':failure} if failure else {})}))
raise SystemExit(1 if failure else 0)
