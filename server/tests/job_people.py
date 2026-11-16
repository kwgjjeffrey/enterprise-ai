"""HTTP regression against an isolated ats_job_people_check database and local API.
Start the migrated server with /tmp/ats-job-people-check/auth.json on port 4613.
Fixture accounts and sessions never enter a normal or production workspace.
"""
import base64
import hashlib
import json
import os
from pathlib import Path
import secrets
import subprocess
import urllib.error
import urllib.request
import uuid

DB = os.environ.get('ATS_TEST_DATABASE_URL', 'postgresql://127.0.0.1/ats_job_people_check')
assert DB.rsplit('/', 1)[-1] == 'ats_job_people_check', 'Use the isolated database only'
BASE = 'http://127.0.0.1:4613'
PRIVATE = Path('/tmp/ats-job-people-check')
roles = ['owner', 'collaborator', 'manager', 'evaluator', 'interviewer', 'unrelated']
people = {role: str(uuid.uuid4()) for role in roles}
tokens = {role: secrets.token_urlsafe(32) for role in roles}
sql = ["TRUNCATE talents,jobs,leads,auth_users CASCADE;"]
for role in roles:
    digest = base64.urlsafe_b64encode(hashlib.sha256(tokens[role].encode()).digest()).decode().rstrip('=')
    sql.append(f"INSERT INTO auth_users(id,issuer,subject,email,display_name) VALUES('{people[role]}','https://fixture.example.test','{people[role]}','{role}@example.test','{role.title()}');")
    sql.append(f"INSERT INTO auth_sessions(token_hash,user_id,provider_id) VALUES('{digest}','{people[role]}','fixture');")
subprocess.run(['psql', DB, '-v', 'ON_ERROR_STOP=1', '-q'], input='\n'.join(sql), text=True, check=True)
checks = []
def req(role, path, body=None, method=None, expected=200):
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(BASE + path, data=data, method=method, headers={
        'Cookie': 'ats-session=' + tokens[role], 'Content-Type': 'application/json', 'Origin': BASE,
    })
    try:
        with urllib.request.urlopen(request) as response:
            code, raw = response.status, response.read()
    except urllib.error.HTTPError as error:
        code, raw = error.code, error.read()
    assert code == expected, (role, path, code, raw.decode())
    checks.append(f'{role}: {request.get_method()} {path} -> {code}')
    return json.loads(raw) if raw else None

job = req('owner', '/api/jobs', {'title': 'Job people acceptance', 'status': 'open',
    'collaboratorIds': [people['collaborator']], 'hiringManagerId': people['manager'],
    'resumeEvaluatorIds': [people['evaluator']], 'interviewerIds': [people['interviewer']]}, expected=201)
assert job['ownerId'] == people['owner']
talent = req('owner', '/api/talent', {'name': 'Job people candidate', 'phoneE164': 'job-people-' + uuid.uuid4().hex,
    'availability': 'open', 'resume': {'summary': 'Isolated test resume', 'skills': [], 'experience': [], 'education': []}}, expected=201)
app = req('owner', '/api/applications', {'jobId': job['id'], 'talentId': talent['id']}, expected=201)
aid = app['id']
for role in ['owner', 'collaborator', 'manager']:
    assert any(row['id'] == job['id'] for row in req(role, '/api/jobs'))
    req(role, '/api/jobs/' + job['id'])
    req(role, '/api/applications/' + aid)
    req(role, '/api/applications/' + aid + '/activities')
    result = req(role, '/api/sql/query', {'query': 'SELECT count(*) AS n FROM "recruitment/tables/jobs"'})
    assert result['rows'][0][0] >= 1
for role in ['evaluator', 'interviewer', 'unrelated']:
    assert not any(row['id'] == job['id'] for row in req(role, '/api/jobs'))
    for path in ['/api/jobs/' + job['id'], '/api/applications/' + aid,
        '/api/applications/' + aid + '/activities', '/api/applications/' + aid + '/pending-evaluations',
        '/api/applications/' + aid + '/job-people']:
        req(role, path, expected=404)
    encoded = '%' + format(ord(job['id'][0]), '02X') + job['id'][1:]
    req(role, '/api/jobs/' + encoded, expected=404)
    req(role, '/api/applications/' + aid + '/stage', {'stage': 'screening', 'expectedStage': 'applied'}, method='PATCH', expected=404)
    req(role, '/api/evaluation-tasks', {'applicationId': aid, 'assigneeIds': [people[role]]}, expected=404)
    for query in ['SELECT count(*) AS n FROM "recruitment/tables/jobs"', 'SELECT count(*) AS n FROM "recruitment/tables/applications"',
        'WITH j AS (SELECT * FROM "recruitment/tables/jobs") SELECT count(*) AS n FROM j',
        'WITH jobs AS (SELECT * FROM "recruitment/tables/jobs") SELECT count(*) AS n FROM jobs',
        'WITH applications AS (SELECT * FROM "recruitment/tables/applications") SELECT count(*) AS n FROM applications',
        'SELECT count(*) AS n FROM "recruitment/tables/jobs" j JOIN "recruitment/tables/applications" a ON a.job_id=j.id']:
        assert req(role, '/api/sql/query', {'query': query})['rows'][0][0] == 0
req('unrelated', '/api/sql/query', {'query': 'WITH auth_users AS (SELECT * FROM auth_users) SELECT * FROM auth_users'}, expected=400)
# Invalid batch leaves both assignments and defaults unchanged.
req('owner', '/api/evaluation-tasks', {'applicationId': aid, 'assigneeIds': [people['evaluator'], str(uuid.uuid4())], 'saveToJob': True}, expected=400)
assert req('owner', '/api/applications/' + aid + '/pending-evaluations') == []
assigned = req('owner', '/api/evaluation-tasks', {'applicationId': aid, 'assigneeIds': [people['evaluator'], people['owner']], 'saveToJob': True})
assert len(assigned['ids']) == 2
assert set(req('owner', '/api/jobs/' + job['id'])['resumeEvaluatorIds']) == {people['evaluator'], people['owner']}
req('evaluator', '/api/applications/' + aid)
req('evaluator', '/api/jobs/' + job['id'], expected=404)
# Checkbox off does not change defaults; retries reuse pending tasks.
again = req('owner', '/api/evaluation-tasks', {'applicationId': aid, 'assigneeIds': [people['manager']], 'saveToJob': False})
assert set(req('owner', '/api/jobs/' + job['id'])['resumeEvaluatorIds']) == {people['evaluator'], people['owner']}
assert req('owner', '/api/evaluation-tasks', {'applicationId': aid, 'assigneeIds': [people['manager']]})['id'] == again['id']
# Interview default is not a permission until an actual arrangement is assigned.
arrangement = {'kind': 'interview_arrangement', 'title': 'Job people interview', 'interviewer': 'Interviewer',
    'interviewerId': people['interviewer'], 'scheduledAt': 1794650400000, 'endsAt': 1794654000000,
    'timeZone': 'Asia/Shanghai', 'mode': 'remote', 'location': '', 'status': 'scheduled', 'saveToJob': False}
interview = req('owner', '/api/applications/' + aid + '/activities', arrangement, expected=201)
assert req('owner', '/api/jobs/' + job['id'])['interviewerIds'] == [people['interviewer']]
req('interviewer', '/api/applications/' + aid)
req('interviewer', '/api/jobs/' + job['id'], expected=404)
arrangement.update(interviewerId=people['owner'], saveToJob=True)
req('owner', '/api/applications/' + aid + '/activities', arrangement, expected=201)
assert set(req('owner', '/api/jobs/' + job['id'])['interviewerIds']) == {people['interviewer'], people['owner']}
req('owner', '/api/applications/' + aid + '/activities', arrangement, expected=201)
assert len(req('owner', '/api/jobs/' + job['id'])['interviewerIds']) == 2
req('unrelated', '/api/applications/' + aid, expected=404)
# A revoked request loses the task-specific grant without changing job roles.
pending = req('owner', '/api/applications/' + aid + '/pending-evaluations')
evaluation = next(task for task in pending if task['assigneeId'] == people['evaluator'])
req('owner', '/api/evaluation-tasks/' + evaluation['id'] + '/withdraw', {'expectedAssigneeId': people['evaluator']})
req('evaluator', '/api/applications/' + aid, expected=404)
assert req('evaluator', '/api/sql/query', {'query': 'SELECT count(*) AS n FROM "recruitment/tables/applications"'})['rows'][0][0] == 0
lead = req('owner', '/api/leads', {'name': 'Job people lead'}, expected=201)
assert lead['ownerId'] == people['owner']
assert req('owner', '/api/leads/' + lead['id'], {'field': 'ownerId', 'value': people['manager']}, method='PATCH')['ownerId'] == people['manager']
assert req('owner', '/api/leads/' + lead['id'])['ownerId'] == people['manager']
assert req('owner', '/api/leads/' + lead['id'], {'field': 'ownerId', 'value': None}, method='PATCH')['ownerId'] is None
state = {'people': people, 'tokens': tokens, 'jobId': job['id'], 'applicationId': aid, 'talentId': talent['id'], 'leadId': lead['id']}
(PRIVATE / 'fixtures.json').write_text(json.dumps(state))
os.chmod(PRIVATE / 'fixtures.json', 0o600)
Path('packaging/verification/job-people-api-2026-11-13.json').write_text(json.dumps({'environment': 'isolated local PostgreSQL and actual HTTP API', 'checks': checks, 'result': 'passed'}, indent=2) + '\n')
print(f'Passed {len(checks)} HTTP checks: access roles, defaults, atomic batches, retry, revocation and Lead ownership')
