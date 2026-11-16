"""Owned Application pipeline fixtures and API assertions for Dev Suite."""
import argparse
import json
import sys
import time
import uuid
from pathlib import Path
import fixture as base


def populate():
    f=base.Fixture('application-pipeline')
    data={**f.data,'otherApplications':[],'otherTalents':[],'otherJobs':[]}
    try:
        person=base.request('/api/talent/'+data['talentId'])
        person.update(tags=['Distributed systems'],resume={'summary':'Candidate decision fixture','skills':['Rust'],'experience':[{'company':'Pipeline Labs','role':'Staff Engineer','start':'2020-01','end':None,'description':'Hiring systems'}],'education':[{'school':'Pipeline University','degree':'BSc','field':'Computer Science','graduationYear':2019}]})
        base.request('/api/talent/'+data['talentId'],person,'PUT')
        for name,stage,status in [('Interview','interview','active'),('Hired','hired','active'),('Archived','offer','archived')]:
            person=base.request('/api/talent',{'name':data['marker']+' '+name,'phoneE164':'pipeline-'+uuid.uuid4().hex,'availability':'open'},expected=201)
            data['otherTalents'].append(person['id'])
            app=base.request('/api/applications',{'jobId':data['jobId'],'talentId':person['id']},expected=201)
            data['otherApplications'].append(app['id'])
            app=base.request('/api/applications/'+app['id']+'/stage',{'stage':stage,'expectedStage':'screening'},'PATCH')
            if status=='archived':base.request('/api/applications/'+app['id']+'/status',{'status':'archived','expectedStatus':'active','expectedUpdatedAt':app['updatedAt'],'archiveReasons':['Candidate withdrew']},'PATCH')
        empty=base.request('/api/jobs',{'title':data['marker']+' Empty','status':'open'},expected=201);data['otherJobs'].append(empty['id'])
        return data
    except Exception:
        cleanup(data)
        raise


def cleanup(data):
    for aid in data.get('otherApplications',[]):base.sql('DELETE FROM applications WHERE id='+base.literal(aid)+';')
    for tid in data.get('otherTalents',[]):base.sql('DELETE FROM talents WHERE id='+base.literal(tid)+' AND name LIKE '+base.literal(data['marker']+'%')+';')
    for jid in data.get('otherJobs',[]):base.sql('DELETE FROM jobs WHERE id='+base.literal(jid)+' AND title LIKE '+base.literal(data['marker']+'%')+';')
    base.cleanup(data)


def scenario():
    data=populate();path='/api/applications/'+data['applicationId']
    try:
        app=base.request(path)
        base.check('New application starts active in Screening',[app['status'],app['stage'],app['archiveReasons']],['active','screening',[]])
        pipeline=base.request('/api/applications/pipeline?jobId='+data['jobId'])[0]
        base.check('All Active includes Hired',[pipeline['active'],pipeline['archived'],pipeline['stages']['hired']],[3,1,1])
        rows=base.request('/api/applications?jobId='+data['jobId']+'&status=active&stage=screening&q=Pipeline%20Labs')
        base.check('Decision row includes canonical work and education',[rows[0]['candidate']['recentWork'][0]['company'],rows[0]['candidate']['education'][0]['school']],['Pipeline Labs','Pipeline University'])
        for stage in ['applied','rejected','withdrawn']:
            stored=base.bindings();request=base.urllib.request.Request(base.ORIGIN+path+'/stage',data=json.dumps({'stage':stage,'expectedStage':'screening'}).encode(),method='PATCH',headers={'Origin':base.ORIGIN,'Content-Type':'application/json','Cookie':'ats-session='+stored['people']['owner']['session']})
            try:
                with base.urllib.request.urlopen(request) as response:code=response.status
            except base.urllib.error.HTTPError as error:code=error.code
            base.check('Legacy stage '+stage+' is rejected',code,422)
        base.request(path+'/stage',{'stage':'offer','expectedStage':'interview'},'PATCH',expected=409)
        changed=base.request(path+'/stage',{'stage':'interview','expectedStage':'screening'},'PATCH')
        stale={'status':'archived','expectedStatus':'active','expectedUpdatedAt':app['updatedAt'],'archiveReasons':['Not a fit']}
        base.request(path+'/status',stale,'PATCH',expected=409)
        body={**stale,'expectedUpdatedAt':changed['updatedAt'],'archiveReasons':[]}
        base.request(path+'/status',body,'PATCH',expected=400)
        body['archiveReasons']=[' Not a fit ','Custom timing','not a fit']
        archived=base.request(path+'/status',body,'PATCH')
        base.check('Archive retains stage and merges normalized custom reasons',[archived['status'],archived['stage'],archived['archiveReasons']],['archived','interview',['Not a fit','Custom timing']])
        repeated=base.request(path+'/status',body,'PATCH')
        base.check('Archive retry is idempotent',repeated['updatedAt'],archived['updatedAt'])
        base.check('One archive history record',base.sql('SELECT count(*) FROM application_status_changes WHERE application_id='+base.literal(data['applicationId'])),'1')
        base.request(path+'/stage',{'stage':'offer','expectedStage':'interview'},'PATCH',expected=409)
        rows=base.request('/api/applications?jobId='+data['jobId']+'&status=archived')
        base.check('Archived filter returns both archived candidates',len(rows),2)
        pipeline=base.request('/api/applications/pipeline?jobId='+data['jobId'])[0]
        base.check('Archive removes active stage count',[pipeline['active'],pipeline['archived'],pipeline['stages']['interview']],[2,2,1])
        visible=base.request('/api/sql/query',{'query':'SELECT status,stage,archive_reasons FROM "recruitment/tables/applications" WHERE id='+base.literal(data['applicationId'])})['rows'][0]
        base.check('Agent SQL reads the same persisted status',visible[0],'archived')
        restored=base.request(path+'/status',{'status':'active','expectedStatus':'archived','expectedUpdatedAt':archived['updatedAt'],'archiveReasons':[]},'PATCH')
        base.check('Restore resumes retained stage and clears current reasons',[restored['status'],restored['stage'],restored['archiveReasons']],['active','interview',[]])
        base.check('Archive and restore history retained',base.sql('SELECT count(*) FROM application_status_changes WHERE application_id='+base.literal(data['applicationId'])),'2')
        base.request(path+'/status',body,'PATCH',role='unrelated',expected=404)
        base.check('Unrelated account sees no job pipeline',len(base.request('/api/applications/pipeline?jobId='+data['jobId'],role='unrelated')),0)
        base.request('/api/evaluation-tasks',{'applicationId':data['applicationId'],'assigneeIds':[base.bindings()['people']['evaluator']['id']]})
        evaluator=base.request('/api/applications/pipeline?jobId='+data['jobId'],role='evaluator')[0]
        base.check('Assigned evaluator counts only authorized application',[evaluator['active'],evaluator['archived']],[1,0])
        base.check('Empty jobs remain selectable',base.request('/api/applications/pipeline?jobId='+data['otherJobs'][0])[0]['active'],0)
    finally:cleanup(data)


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('operation',choices=['scenario','fixture','cleanup','inspect']);parser.add_argument('--database-url',default=base.DB);parser.add_argument('--api-origin',default=base.ORIGIN);parser.add_argument('--fixture-directory',default=str(base.PRIVATE));args=parser.parse_args()
    base.DB=args.database_url;base.ORIGIN=args.api_origin.rstrip('/');base.PRIVATE=Path(args.fixture_directory);base.BINDINGS=base.PRIVATE/'bindings.json'
    try:
        if args.operation=='fixture':output=populate()
        elif args.operation=='cleanup':cleanup(json.load(sys.stdin));output={'checks':base.CHECKS}
        elif args.operation=='inspect':
            data=json.load(sys.stdin);output={'application':base.request('/api/applications/'+data['applicationId']),'pipeline':base.request('/api/applications/pipeline?jobId='+data['jobId'])[0]}
        else:scenario();output={'checks':base.CHECKS}
        print(json.dumps(output))
    except Exception as error:
        print(json.dumps({'checks':base.CHECKS,'error':str(error)}));raise SystemExit(1)
