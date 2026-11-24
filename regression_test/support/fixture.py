"""Disposable recruiting fixtures and API checks; secrets stay in an external private file."""
import argparse
import base64
from concurrent.futures import ThreadPoolExecutor
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid

PRIVATE = Path(os.environ.get('ATS_REGRESSION_HOME', '/tmp/ats-domain-regression'))
BINDINGS = PRIVATE / 'bindings.json'
DB = os.environ.get('ATS_TEST_DATABASE_URL', 'postgresql://127.0.0.1/ats_domain_migration_check')
ORIGIN = os.environ.get('ATS_TEST_ORIGIN', 'http://127.0.0.1:4620').rstrip('/')
ROLES = ['owner', 'collaborator', 'evaluator', 'interviewer', 'unrelated', 'replacement']
CHECKS = []

def sql(statement):
    assert DB.rsplit('/', 1)[-1].startswith('ats_domain_'), 'Use the isolated domain regression database'
    result = subprocess.run(['psql', DB, '-XAtq', '-v', 'ON_ERROR_STOP=1'], input=statement, text=True, capture_output=True)
    if result.returncode:
        raise AssertionError('Database check failed: ' + result.stderr[-1200:])
    return result.stdout.strip()

def literal(value):
    return "'" + str(value).replace("'", "''") + "'"

def bootstrap():
    PRIVATE.mkdir(parents=True, exist_ok=True, mode=0o700)
    people = {}
    for role in ROLES:
        subject = 'domain-regression-' + role
        uid = sql("INSERT INTO auth_users(issuer,subject,email,display_name) VALUES('https://fixture.example.test'," + literal(subject) + ',' + literal(role+'@regression.example.test') + ',' + literal('Regression '+role.title()) + ") ON CONFLICT(issuer,subject) DO UPDATE SET email=excluded.email RETURNING id;")
        session = secrets.token_urlsafe(32)
        digest = base64.urlsafe_b64encode(hashlib.sha256(session.encode()).digest()).decode().rstrip('=')
        sql("DELETE FROM auth_sessions WHERE user_id="+literal(uid)+"; INSERT INTO auth_sessions(token_hash,user_id,provider_id) VALUES("+literal(digest)+','+literal(uid)+",'fixture');")
        people[role] = {'id':uid, 'session':session}
    BINDINGS.write_text(json.dumps({'origin':ORIGIN,'people':people}))
    BINDINGS.chmod(0o600)
    return {'ready':True,'roles':ROLES}

def bindings():
    return json.loads(BINDINGS.read_text())

def request(path, body=None, method=None, role='owner', expected=200):
    stored = bindings()
    data = None if body is None else json.dumps(body).encode()
    assert stored['origin']==ORIGIN, 'Prepare fixture credentials for the selected API origin'
    headers={'Content-Type':'application/json','Origin':ORIGIN}
    if role is not None:
        headers['Cookie']='ats-session='+stored['people'][role]['session']
    req=urllib.request.Request(ORIGIN+path,data=data,method=method,headers=headers)
    try:
        with urllib.request.urlopen(req,timeout=12) as response:
            status,raw=response.status,response.read()
    except urllib.error.HTTPError as error:
        status,raw=error.code,error.read()
    value=json.loads(raw) if raw else None
    if status != expected:
        message=value.get('message','Unexpected response') if isinstance(value,dict) else 'Unexpected response'
        raise AssertionError(f'{role} {req.get_method()} {path}: expected {expected}, got {status}: {message}')
    return value

def check(name,actual,expected):
    CHECKS.append({'name':name,'actual':actual,'expected':expected})
    if actual != expected:
        raise AssertionError(f'{name}: expected {expected!r}, got {actual!r}')

class Fixture:
    def __init__(self,name):
        self.data={'marker':'Regression '+name+' '+uuid.uuid4().hex[:10]}
        try:
            people=bindings()['people']
            job=request('/api/jobs',{'title':self.data['marker'],'status':'open','collaboratorIds':[people['collaborator']['id']],**({'department':self.data['marker']} if name=='mf-viz' else {})},expected=201)
            self.data['jobId']=job['id']
            talent=request('/api/talent',{'name':self.data['marker'],'phoneE164':'regression-'+uuid.uuid4().hex,'availability':'open','resume':{'summary':'Isolated domain migration fixture','skills':[],'experience':[],'education':[]}},expected=201)
            self.data['talentId']=talent['id']
            app=request('/api/applications',{'jobId':job['id'],'talentId':talent['id']},expected=201)
            self.data['applicationId']=app['id']
            self.data['interviewerId']=people['interviewer']['id']
            self.data['ownerId']=people['owner']['id']
        except Exception:
            self.cleanup()
            raise
    @property
    def app(self):return self.data['applicationId']
    @property
    def path(self):return '/api/applications/'+self.app
    def create(self,body):return request(self.path+'/activities',body,expected=201)
    def update(self,record,body,role='owner',expected=200):return request(self.path+'/activities/'+record['id'],body,'PUT',role,expected)
    def rows(self,domain):return request(self.path+'/'+domain)
    def cleanup(self):cleanup(self.data)

def cleanup(data):
    app=data.get('applicationId')
    if app:
        sql("DELETE FROM resume_evaluation_tasks WHERE application_id="+literal(app)+"; DELETE FROM applications WHERE id="+literal(app)+";")
    if data.get('talentId'):sql("DELETE FROM talents WHERE id="+literal(data['talentId'])+" AND name="+literal(data['marker'])+';')
    if data.get('jobId'):sql("DELETE FROM jobs WHERE id="+literal(data['jobId'])+" AND title="+literal(data['marker'])+';')
    if app:check('Owned application removed',sql('SELECT count(*) FROM applications WHERE id='+literal(app)),'0')

def count(table,app):return int(sql('SELECT count(*) FROM '+table+' WHERE application_id='+literal(app)))

def evaluation(f):
    forged=bindings()['people']['unrelated']['id']
    body={'kind':'resume_evaluation','title':'Resume evaluation','notes':'Initial assessment','outcome':'yes','reasons':[' Custom reason ','Custom reason'],'reviewerId':forged,'reviewer':'Forged'}
    record=f.create(body)
    check('Evaluation author is authenticated owner',record['reviewerId'],f.data['ownerId'])
    check('Evaluation reasons are normalized',record['reasons'],['Custom reason'])
    check('Evaluation stored in its own table',count('resume_evaluations',f.app),1)
    changed={**body,'notes':'Revised evaluation','outcome':'no'}
    f.update(record,changed)
    check('Evaluation edit persisted through native read',f.rows('resume-evaluations')[0]['notes'],'Revised evaluation')
    f.update(record,changed,role='collaborator',expected=409)
    for reasons in [[' '],['x'*121],['Reason']*31]:
        request(f.path+'/activities',{**body,'reasons':reasons},expected=400)
    for outcome in ['mixed','strong_yes']:
        request(f.path+'/activities',{**body,'outcome':outcome},expected=400)
    assigned=request('/api/evaluation-tasks',{'applicationId':f.app,'assigneeIds':[bindings()['people']['evaluator']['id']]})
    task=assigned['id']
    def complete(_):
        stored=bindings();data=json.dumps(body).encode();req=urllib.request.Request(stored['origin']+'/api/evaluation-tasks/'+task+'/complete',data=data,headers={'Origin':stored['origin'],'Content-Type':'application/json','Cookie':'ats-session='+stored['people']['evaluator']['session']})
        try:
            with urllib.request.urlopen(req) as response:return response.status
        except urllib.error.HTTPError as error:return error.code
    with ThreadPoolExecutor(max_workers=2) as pool:statuses=sorted(pool.map(complete,range(2)))
    check('Concurrent task completion commits exactly once',statuses,[200,409])
    check('Exactly one task evaluation exists',count('resume_evaluations',f.app),2)
    tasks=request('/api/evaluation-tasks',role='evaluator')
    done=next(x for x in tasks if x['id']==task)
    check('Task retains frontend activityId contract',done['activityId'] is not None,True)
    check('Task foreign key references its evaluation',sql("SELECT count(*) FROM resume_evaluation_tasks t JOIN resume_evaluations e ON e.id=t.evaluation_id AND e.application_id=t.application_id WHERE t.id="+literal(task)),'1')
    check('Unrelated account cannot read evaluations',request('/api/sql/query',{'query':'SELECT count(*) AS n FROM "recruitment/tables/resume_evaluations"'},role='unrelated')['rows'][0][0],0)

def assessment(f):
    body={'kind':'test','title':'Test','status':'pending','score':None}
    record=f.create(body)
    check('Empty assessment score preserved',f.rows('assessments')[0]['score'],None)
    f.update(record,{**body,'status':'passed','score':87})
    saved=f.rows('assessments')[0]
    check('Assessment status and score persisted',[saved['status'],saved['score']],['passed',87])
    for bad in [-1,101]:request(f.path+'/activities',{**body,'score':bad},expected=400)
    request(f.path+'/assessments',{'title':'Invalid status','status':'unknown'},expected=400)
    check('Invalid assessment creates no row',count('assessments',f.app),1)

def arrangement_body(f,**overrides):
    now=int(time.time()*1000)+86400000
    return {'kind':'interview_arrangement','title':'Regression scheduled interview','interviewerId':f.data['interviewerId'],'interviewer':'Ignored display name','scheduledAt':now,'endsAt':now+3600000,'timeZone':'Asia/Shanghai','mode':'remote','location':'','status':'scheduled','saveToJob':False,**overrides}

def arrangement(f):
    body=arrangement_body(f,saveToJob=True)
    record=f.create(body)
    saved=f.rows('interview-arrangements')[0]
    check('Interview times and time zone preserved',[saved['scheduledAt'],saved['endsAt'],saved['timeZone']],[body['scheduledAt'],body['endsAt'],'Asia/Shanghai'])
    check('Interviewer account is authoritative',saved['interviewer'],'Regression Interviewer')
    check('Save to job updates interviewer defaults',request('/api/jobs/'+f.data['jobId'])['interviewerIds'],[f.data['interviewerId']])
    request(f.path+'/activities/'+record['id']+'/minutes',{'minutes':'Persisted interview minutes'},'PUT')
    f.update(record,{**body,'saveToJob':False,'location':'Updated venue','minutes':'Attempted replacement'})
    check('Scheduling update preserves minutes',f.rows('interview-arrangements')[0]['minutes'],'Persisted interview minutes')
    room=request(f.path+'/activities/'+record['id']+'/video',{},'POST')
    host=request('/api/interviews/'+room['id']+'/host-session',{},'POST')
    check('Video room reads typed interview schedule',host['scheduledAt'],body['scheduledAt'])
    check('Room foreign key references arrangement',sql('SELECT arrangement_id FROM interview_rooms WHERE id='+literal(room['id'])),record['id'])
    f.update(record,{**body,'saveToJob':False,'status':'cancelled'})
    request('/api/interviews/'+room['id']+'/host-session',{},'POST',expected=404)
    f.update(record,{**body,'saveToJob':False})
    check('Cancelled interview can be rescheduled',f.rows('interview-arrangements')[0]['status'],'scheduled')
    request(f.path+'/activities',{**body,'endsAt':body['scheduledAt']},expected=400)
    check('Interview assignment grants application visibility',request(f.path,role='interviewer')['id'],f.app)
    task=next(x for x in request('/api/interview-tasks',role='interviewer') if x['id']==record['id'])
    check('Interview task uses typed times',task['scheduledAt'],body['scheduledAt'])

def feedback(f):
    scheduled=f.create(arrangement_body(f))
    body={'kind':'interview','title':'Interview feedback','arrangementId':scheduled['id'],'interviewerId':f.data['interviewerId'],'occurredAt':int(time.time()*1000),'outcome':'yes','notes':'Evidence-based feedback'}
    def submit(_):
        try:f.create(body);return 201
        except AssertionError as error:
            if 'got 409' in str(error):return 409
            raise
    with ThreadPoolExecutor(max_workers=2) as pool:statuses=sorted(pool.map(submit,range(2)))
    check('Concurrent feedback commits once',statuses,[201,409])
    check('One physical feedback row',count('interview_feedback',f.app),1)
    check('Feedback atomically completes arrangement',f.rows('interview-arrangements')[0]['status'],'completed')
    record=f.rows('interview-feedback')[0]
    f.update(record,{**body,'outcome':'strong_yes','notes':'Updated recommendation'})
    check('Feedback edit persisted',f.rows('interview-feedback')[0]['outcome'],'strong_yes')
    other=Fixture('cross-application-feedback')
    try:request(other.path+'/activities',body,expected=404)
    finally:other.cleanup()
    direct=f.create({**body,'arrangementId':None,'title':'Direct interview feedback'})
    check('Direct feedback creates a linked arrangement',direct['arrangementId'] is not None,True)
    check('Direct feedback stored separately',count('interview_feedback',f.app),2)
    check('Both arrangements are completed',sorted(x['status'] for x in f.rows('interview-arrangements')),['completed','completed'])

def offer(f):
    body={'kind':'offer','title':'Offer','status':'draft','terms':'USD 120,000; equity; start date negotiable','notes':'Offer-specific record'}
    record=f.create(body)
    for status in ['extended','accepted','declined','withdrawn','draft']:
        f.update(record,{**body,'status':status,'terms':body['terms']+' / '+status})
        saved=f.rows('offers')[0]
        check('Offer '+status+' persisted',[saved['status'],saved['terms']],[status,body['terms']+' / '+status])
    request(f.path+'/activities',{**body,'status':'not-a-status'},expected=400)
    request(f.path+'/offers',{**body,'terms':'x'*12001},expected=400)
    check('Offer remains one independent row',count('offers',f.app),1)
    check('Offer terms are directly queryable',request('/api/sql/query',{'query':"SELECT terms FROM \"recruitment/tables/offers\" WHERE id='"+record['id']+"'"})['rows'][0][0],body['terms']+' / draft')

def access(f):
    rows={
      'resume_evaluations':f.create({'kind':'resume_evaluation','title':'Resume evaluation','outcome':'yes'}),
      'assessments':f.create({'kind':'test','title':'Test','status':'passed','score':90}),
      'interview_arrangements':f.create(arrangement_body(f)),
      'offers':f.create({'kind':'offer','title':'Offer','status':'draft','terms':'Restricted offer terms'}),
    }
    rows['interview_feedback']=f.create({'kind':'interview','title':'Direct feedback','interviewerId':f.data['interviewerId'],'outcome':'yes','occurredAt':int(time.time()*1000)})
    slugs={'resume_evaluations':'resume-evaluations','assessments':'assessments','interview_arrangements':'interview-arrangements','interview_feedback':'interview-feedback','offers':'offers'}
    for table,slug in slugs.items():
        request(f.path+'/'+slug,role='unrelated',expected=404)
        request(f.path+'/'+slug,{'title':'Forbidden'},role='unrelated',expected=404)
        visible=request(f.path+'/'+slug,role='collaborator')
        check('Collaborator can read '+table,rows[table]['id'] in [r['id'] for r in visible],True)
        for query in ['SELECT count(*) AS n FROM \"recruitment/tables/'+table+'\"', 'WITH allowed AS (SELECT * FROM \"recruitment/tables/'+table+'\") SELECT count(*) AS n FROM allowed']:
            check('Unrelated SQL cannot read '+table,request('/api/sql/query',{'query':query},role='unrelated')['rows'][0][0],0)
    request('/api/sql/query',{'query':'SELECT * FROM activities'},expected=400)
    task=request('/api/evaluation-tasks',{'applicationId':f.app,'assigneeIds':[bindings()['people']['evaluator']['id']]})
    check('Evaluation assignment grants Application access',request(f.path,role='evaluator')['id'],f.app)
    request('/api/evaluation-tasks/'+task['id']+'/withdraw',{'expectedAssigneeId':bindings()['people']['evaluator']['id']})
    request(f.path,role='evaluator',expected=404)
    check('Withdrawal removes SQL access',request('/api/sql/query',{'query':"SELECT count(*) AS n FROM \"recruitment/tables/offers\" WHERE application_id='"+f.app+"'"},role='evaluator')['rows'][0][0],0)


    people=bindings()['people']
    interviewer_body=arrangement_body(f)
    arranger_body=arrangement_body(f,interviewerId=people['evaluator']['id'])
    interview=request(f.path+'/interview-arrangements',interviewer_body,role='owner',expected=201)
    arranged=request(f.path+'/interview-arrangements',arranger_body,role='collaborator',expected=201)
    check('Interview retains its authenticated arranger',arranged['arrangedBy'],people['collaborator']['id'])
    request('/api/evaluation-tasks',{'applicationId':f.app,'assigneeIds':[people['evaluator']['id']]})
    sql("UPDATE jobs SET owner_id="+literal(people['replacement']['id'])+", collaborator_ids='{}' WHERE id="+literal(f.data['jobId']))

    for role in ['owner','collaborator','interviewer','evaluator']:
        check(role+' can read application detail',request(f.path,role=role)['id'],f.app)
        check(role+' can list application',f.app in [row['id'] for row in request('/api/applications',role=role)],True)
        check(role+' can query application details through SQL',request('/api/sql/query',{'query':"SELECT count(*) FROM \"recruitment/tables/offers\" WHERE application_id="+literal(f.app)},role=role)['rows'][0][0],1)
    request(f.path,role='unrelated',expected=404)
    request(f.path+'/stage',{'stage':'offer'},'PATCH',role='interviewer',expected=404)
    request(f.path+'/interview-arrangements/'+arranged['id'],arranger_body,'PUT',role='interviewer',expected=404)
    request(f.path+'/interview-arrangements/'+interview['id'],interviewer_body,'PUT',role='interviewer')
    request(f.path+'/interview-arrangements/'+arranged['id'],arranger_body,'PUT',role='collaborator')
    feedback_body={'title':'Interview feedback','occurredAt':int(time.time()*1000),'outcome':'yes'}
    request(f.path+'/interview-feedback',{**feedback_body,'arrangementId':arranged['id']},role='interviewer',expected=404)
    request(f.path+'/interview-feedback',{**feedback_body,'arrangementId':interview['id']},role='interviewer',expected=201)
    request(f.path+'/interview-feedback',{**feedback_body,'arrangementId':arranged['id']},role='collaborator',expected=201)


    evaluation_only=Fixture('evaluation-roles')
    try:
        task=request('/api/evaluation-tasks',{'applicationId':evaluation_only.app,'assigneeIds':[people['evaluator']['id']]})
        sql("UPDATE jobs SET owner_id="+literal(people['replacement']['id'])+", collaborator_ids='{}' WHERE id="+literal(evaluation_only.data['jobId']))
        for role in ['owner','evaluator']:
            check('Evaluation '+role+' can read application',request(evaluation_only.path,role=role)['id'],evaluation_only.app)
            check('Evaluation '+role+' can query application',request('/api/sql/query',{'query':"SELECT count(*) FROM \"recruitment/tables/applications\" WHERE id="+literal(evaluation_only.app)},role=role)['rows'][0][0],1)
        request('/api/evaluation-tasks/'+task['id']+'/withdraw',{'expectedAssigneeId':people['evaluator']['id']})
        for role in ['owner','evaluator']:
            request(evaluation_only.path,role=role,expected=404)
    finally:
        evaluation_only.cleanup()


def schema(_):
    check('Physical activities table is absent',sql("SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname='activities'"),'0')
    names=['resume_evaluations','assessments','interview_arrangements','interview_feedback','offers']
    for table in names:
        check(table+' is an independent physical table',sql("SELECT relkind FROM pg_class WHERE oid="+literal('public.'+table)+'::regclass'),'r')
        check(table+' has no JSON details column',sql("SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name="+literal(table)+" AND (column_name='details' OR data_type='jsonb')"),'0')
    check('Interview instants use timestamptz',sql("SELECT data_type FROM information_schema.columns WHERE table_schema='public' AND table_name='interview_arrangements' AND column_name='scheduled_at'"),'timestamp with time zone')
    check('Legacy evaluation_tasks table retired',sql("SELECT to_regclass('public.evaluation_tasks') IS NULL"),'t')

SCENARIOS={'resume-evaluation':evaluation,'assessment':assessment,'interview-arrangement':arrangement,'interview-feedback':feedback,'offer':offer,'schema':schema,'access':access}

def serve():
    class Handler(BaseHTTPRequestHandler):
        def log_message(self,*args):pass
        def do_GET(self):
            if self.path=='/health':
                self.send_response(200);self.end_headers();self.wfile.write(b'regression-fixtures');return
            if self.path!='/login':self.send_error(404);return
            stored=bindings();self.send_response(302)
            self.send_header('Set-Cookie','ats-session='+stored['people']['owner']['session']+'; Path=/; HttpOnly; SameSite=Lax')
            self.send_header('Cache-Control','no-store');self.send_header('Location',stored['origin']+'/talent');self.end_headers()
    ThreadingHTTPServer(('127.0.0.1',int(os.environ.get('ATS_TEST_FIXTURE_PORT','4621'))),Handler).serve_forever()

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('operation',choices=['bootstrap','serve','scenario','fixture','cleanup','verify','seed']);parser.add_argument('name',nargs='?');parser.add_argument('--database-url',default=DB);parser.add_argument('--api-origin',default=ORIGIN);parser.add_argument('--fixture-directory',default=str(PRIVATE));args=parser.parse_args()
    DB=args.database_url;ORIGIN=args.api_origin.rstrip('/');PRIVATE=Path(args.fixture_directory);BINDINGS=PRIVATE/'bindings.json'
    fixture=None
    try:
        if args.operation=='bootstrap':output=bootstrap()
        elif args.operation=='serve':serve();output={}
        elif args.operation=='fixture':output=Fixture(args.name or 'GUI').data
        elif args.operation=='cleanup':cleanup(json.load(sys.stdin));output={'checks':CHECKS}
        elif args.operation=='seed':
            data=json.load(sys.stdin);f=object.__new__(Fixture);f.data=data;output=f.create(arrangement_body(f))
        elif args.operation=='verify':
            data=json.load(sys.stdin);table=args.name
            output={'rows':request('/api/applications/'+data['applicationId']+'/'+table)}
        elif args.operation=='scenario':
            if args.name=='schema':schema(None)
            else:
                fixture=Fixture(args.name)
                try:SCENARIOS[args.name](fixture)
                finally:fixture.cleanup();fixture=None
            output={'checks':CHECKS}
        print(json.dumps(output))
    except Exception as error:
        if fixture:
            try:fixture.cleanup()
            except Exception:pass
        print(json.dumps({'checks':CHECKS,'error':str(error)}));raise SystemExit(1)
