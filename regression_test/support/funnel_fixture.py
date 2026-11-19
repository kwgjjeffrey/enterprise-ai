"""Owned Application funnel fixtures; dates span two calendar months on purpose."""
import argparse
from datetime import datetime, timezone, timedelta
import json
import os
from pathlib import Path
import uuid
import fixture as f

def create():
    if (f.PRIVATE/'funnel-fixture.json').exists():
        raise ValueError('Clean the existing owned funnel fixture before creating another.')
    a=f.Fixture('application-funnel');b=None
    receipt={'primary':a.data,'extra':[]}
    try:
        b=f.Fixture('application-funnel-other');receipt['secondary']=b.data
        # Let the owner read a Job actually owned by the collaborator.
        f.sql('UPDATE jobs SET owner_id='+f.literal(f.bindings()['people']['collaborator']['id'])+',collaborator_ids=ARRAY['+f.literal(f.bindings()['people']['owner']['id'])+'::text] WHERE id='+f.literal(b.data['jobId']))
        zone=timezone(timedelta(hours=8));today=datetime.now(zone);month=today.replace(day=1,hour=0,minute=0,second=0,microsecond=0)
        prior=(month-timedelta(days=1)).replace(day=1)
        iso=lambda dt:f.literal(dt.isoformat())+'::timestamptz'
        f.sql('UPDATE applications SET created_at='+iso(prior)+' WHERE id='+f.literal(a.app)+'; UPDATE applications SET created_at='+iso(month)+' WHERE id='+f.literal(b.app))
        for i in range(30):
            talent=f.request('/api/talent',{'name':a.data['marker']+f' extra {i:02}','phoneE164':'regression-'+uuid.uuid4().hex,'availability':'open','resume':{'summary':'Funnel pagination fixture','skills':[],'experience':[],'education':[]}},expected=201)
            receipt['extra'].append({'talentId':talent['id']})
            app=f.request('/api/applications',{'talentId':talent['id'],'jobId':a.data['jobId']},expected=201)
            receipt['extra'][-1]['applicationId']=app['id']
        tasks=f.request('/api/evaluation-tasks',{'applicationId':a.app,'assigneeIds':[f.bindings()['people']['evaluator']['id'],f.bindings()['people']['collaborator']['id']]})
        receipt['task']=next(t['id'] for t in f.request('/api/evaluation-tasks',role='evaluator') if t['applicationId']==a.app)
        for i in range(26):a.create({'kind':'resume_evaluation','title':f'Positive evaluation {i+1:02}','outcome':'yes'})
        a.create({'kind':'resume_evaluation','title':'Negative evaluation','outcome':'no'})
        record=a.create({'kind':'test','title':'Recorded completion','status':'pending'})
        f.check('Pending Test has no completion clock',record['completedAt'],None)
        done=a.update(record,{'kind':'test','title':'Recorded completion','status':'passed','score':88})
        f.check('New Test completion time captured',isinstance(done['completedAt'],int),True)
        edited=a.update(done,{'kind':'test','title':'Recorded completion','status':'passed','score':90})
        f.check('Final result edits preserve completion clock',edited['completedAt'],done['completedAt'])
        pending=a.update(edited,{'kind':'test','title':'Recorded completion','status':'pending'})
        f.check('Reopening Test clears completion clock',pending['completedAt'],None)
        done=a.update(pending,{'kind':'test','title':'Recorded completion','status':'passed','score':88})
        f.check('Completing reopened Test records its clock',isinstance(done['completedAt'],int),True)
        legacy=b.create({'kind':'test','title':'Legacy unknown completion','status':'failed','score':30})
        f.sql('UPDATE assessments SET completed_at=NULL WHERE id='+f.literal(legacy['id']))
        legacy=b.update(legacy,{'kind':'test','title':'Legacy unknown completion','status':'failed','score':30,'notes':'Correcting notes does not invent a completion date.'})
        f.check('Editing legacy Test preserves unknown completion',legacy['completedAt'],None)
        receipt['legacyTest']=legacy['id'];receipt['recordedTest']=done['id']
        def interview(owner,at,outcome,title):
            return owner.create({'kind':'interview','title':title,'interviewerId':f.bindings()['people']['interviewer']['id'],'occurredAt':int(at.timestamp()*1000),'outcome':outcome})
        interview(a,prior+timedelta(days=6,hours=12),'no','Earlier month interview 1')
        interview(a,month+timedelta(hours=12),'yes','Current month interview 2')
        for i,outcome in enumerate(['yes','mixed','yes','no','no','strong_yes']):
            interview(b,month+timedelta(hours=i+1),outcome,f'Other interview {i+1}')
        receipt.update({'ownerId':f.bindings()['people']['owner']['id'],'otherOwnerId':f.bindings()['people']['collaborator']['id'],'expectedApplications':32})
        file=f.PRIVATE/'funnel-fixture.json';file.write_text(json.dumps(receipt));file.chmod(0o600)
        return {'ready':True,'file':str(file),'applications':32,'checks':f.CHECKS}
    except Exception:
        cleanup(receipt);raise

def cleanup(receipt=None):
    file=f.PRIVATE/'funnel-fixture.json'
    if receipt is None:
        if not file.exists():return {'removed':True}
        receipt=json.loads(file.read_text())
    for row in receipt.get('groups',[]):f.cleanup(row)
    for row in receipt.get('extra',[]):
        if row.get('applicationId'):f.sql('DELETE FROM applications WHERE id='+f.literal(row['applicationId']))
        f.sql('DELETE FROM talents WHERE id='+f.literal(row['talentId']))
    for key in ['secondary','primary']:
        if key in receipt:f.cleanup(receipt[key])
    file.unlink(missing_ok=True)
    return {'removed':True}

def groups():
    file=f.PRIVATE/'funnel-fixture.json'
    receipt=json.loads(file.read_text());rows=receipt.setdefault('groups',[])
    for i in range(len(rows),26):
        item=f.Fixture('application-funnel-sort-'+str(i))
        rows.append(item.data);file.write_text(json.dumps(receipt))
    return {'ready':True,'additionalGroups':len(rows),'totalGroups':28,'totalApplications':58}

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('operation',choices=['create','groups','cleanup'])
    parser.add_argument('--database-url',default=f.DB);parser.add_argument('--api-origin',default=f.ORIGIN);parser.add_argument('--fixture-directory',default=str(f.PRIVATE));args=parser.parse_args()
    f.DB=args.database_url;f.ORIGIN=args.api_origin;f.PRIVATE=Path(args.fixture_directory);f.BINDINGS=f.PRIVATE/'bindings.json'
    print(json.dumps({'create':create,'groups':groups,'cleanup':cleanup}[args.operation]()))
