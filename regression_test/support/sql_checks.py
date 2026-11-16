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
    # Native domain access case covers every new domain and assignment revocation.
    f.access(owned)
except Exception as error:
    failure=str(error)
finally:
    if hidden:f.sql('ALTER TABLE public.talents DROP COLUMN sql_probe_hidden')
    if owned:owned.cleanup()

print(json.dumps({'checks':f.CHECKS,**({'error':failure} if failure else {})}))
raise SystemExit(1 if failure else 0)
