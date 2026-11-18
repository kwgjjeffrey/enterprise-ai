"""Owned fixture for contextual Application commands and visible activity counts."""
import argparse,json,time,uuid
from pathlib import Path
import fixture as f
p=argparse.ArgumentParser();p.add_argument('operation',choices=['create','inspect','cleanup']);p.add_argument('--database-url',required=True);p.add_argument('--api-origin',required=True);p.add_argument('--fixture-directory',required=True);a=p.parse_args();f.DB=a.database_url;f.ORIGIN=a.api_origin;f.PRIVATE=Path(a.fixture_directory);f.BINDINGS=f.PRIVATE/'bindings.json';file=f.PRIVATE/'application-menu.json'
def cleanup(v):
 for job in v.get('jobs',[]):f.sql('DELETE FROM resume_evaluation_tasks WHERE application_id IN(SELECT id FROM applications WHERE job_id='+f.literal(job)+'); DELETE FROM applications WHERE job_id='+f.literal(job))
 for job in v.get('jobs',[]):f.sql('DELETE FROM jobs WHERE id='+f.literal(job))
 for talent in v.get('talents',[]):f.sql('DELETE FROM talents WHERE id='+f.literal(talent))
 for dep in v.get('departments',[]):
  c=f.request('/api/config/departments');f.request('/api/config/departments/'+dep,{'expectedRevision':c['revision']},'DELETE')
 for node in reversed(v.get('channels',[])):
  c=f.request('/api/config/channel-sources');f.request('/api/config/channel-sources/'+node,{'expectedRevision':c['revision']},'DELETE')
if a.operation=='create':
 assert not file.exists(),'Do not overwrite owned fixture receipt'
 v={'marker':'Menu '+uuid.uuid4().hex[:10],'applications':[],'jobs':[],'talents':[],'departments':[],'channels':[]}
 def remember():file.write_text(json.dumps(v))
 remember()
 try:
  c=f.request('/api/config/departments');d=f.request('/api/config/departments',{'name':v['marker']+' Department','parentId':None,'expectedRevision':c['revision']},'PUT');v['departments'].append(d['id']);remember()
  t=f.request('/api/talent',{'name':v['marker'],'phoneE164':'menu-'+uuid.uuid4().hex,'availability':'open','resume':{'summary':'Owned menu fixture','skills':[],'experience':[],'education':[]}},expected=201);v['talents'].append(t['id']);remember()
  empty=f.request('/api/talent',{'name':v['marker']+' Empty','phoneE164':'menu-'+uuid.uuid4().hex,'availability':'open','resume':{'summary':'Empty application fixture','skills':[],'experience':[],'education':[]}},expected=201);v['talents'].append(empty['id']);remember()
  for n in range(2):
   j=f.request('/api/jobs',{'title':v['marker']+' Job '+str(n+1),'departmentId':d['id'],'status':'open'},expected=201);v['jobs'].append(j['id']);remember()
   app=f.request('/api/applications',{'jobId':j['id'],'talentId':t['id']},expected=201);v['applications'].append(app['id']);remember()
  c=f.request('/api/config/channel-sources');root=f.request('/api/config/channel-sources',{'name':v['marker']+' Channel','parentId':None,'expectedRevision':c['revision']},'PUT')['id'];v['channels'].append(root);remember()
  c=f.request('/api/config/channel-sources');leaf=f.request('/api/config/channel-sources',{'name':'Referral','parentId':root,'expectedRevision':c['revision']},'PUT')['id'];v['channels'].append(leaf);remember()
  extra=f.request('/api/jobs',{'title':v['marker']+' Job 3','departmentId':d['id'],'status':'open'},expected=201);v['jobs'].append(extra['id']);remember()
  path='/api/applications/'+v['applications'][0]+'/activities'
  def create(body):return f.request(path,body,expected=201)
  create({'kind':'resume_evaluation','title':'Evaluation result','outcome':'yes','reasons':['Relevant background'],'notes':'Owned fixture'})
  task=f.request('/api/evaluation-tasks',{'applicationId':v['applications'][0],'assigneeIds':[f.bindings()['people']['collaborator']['id']]});v['pendingTask']=task['id'];remember()
  create({'kind':'test','title':'Test one','status':'pending','score':None});create({'kind':'test','title':'Test two','status':'passed','score':88})
  now=int(time.time()*1000)+86400000
  arr=create({'kind':'interview_arrangement','title':'Round one','interviewerId':f.bindings()['people']['interviewer']['id'],'scheduledAt':now,'endsAt':now+3600000,'timeZone':'Asia/Shanghai','mode':'remote','status':'scheduled','location':'','saveToJob':False})
  create({'kind':'interview','title':'Round one feedback','arrangementId':arr['id'],'interviewerId':f.bindings()['people']['interviewer']['id'],'occurredAt':int(time.time()*1000),'outcome':'yes'})
  create({'kind':'interview_arrangement','title':'Cancelled round','interviewerId':f.bindings()['people']['interviewer']['id'],'scheduledAt':now+7200000,'endsAt':now+10800000,'timeZone':'Asia/Shanghai','mode':'remote','status':'cancelled','location':'','saveToJob':False})
  create({'kind':'offer','title':'Draft offer','status':'draft','terms':'Owned fixture terms'})
  v['counts']=f.request('/api/applications/'+v['applications'][0]+'/activity-counts');remember();f.check('Visible card counts include pending evaluations and one interview per arrangement',v['counts'],{'resume_evaluation':2,'test':2,'interview':2,'offer':1})
  f.check('Empty Application has actual zero counts',f.request('/api/applications/'+v['applications'][1]+'/activity-counts'),dict.fromkeys(v['counts'],0))
  f.request('/api/applications/'+v['applications'][0]+'/activity-counts',role='unrelated',expected=404)
  f.check('Application summary includes department',f.request('/api/applications?talentId='+t['id'])[0]['department'],v['marker']+' Department')
  print(json.dumps({'fixture':v,'checks':f.CHECKS}))
 except Exception:
  cleanup(v);file.unlink(missing_ok=True);raise
elif a.operation=='inspect':print(json.dumps({'applications':[f.request('/api/applications/'+id) for id in json.loads(file.read_text())['applications']]}))
else:
 v=json.loads(file.read_text());cleanup(v);file.unlink();print(json.dumps({'removed':True}))
