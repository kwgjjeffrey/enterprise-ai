"""Channel source API invariants against case-owned isolated recruiting data."""
import argparse,json,os,uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
p=argparse.ArgumentParser();p.add_argument('--database-url',required=True);p.add_argument('--api-origin',required=True);p.add_argument('--fixture-directory',required=True);a=p.parse_args()
os.environ.update(ATS_TEST_DATABASE_URL=a.database_url,ATS_TEST_ORIGIN=a.api_origin,ATS_REGRESSION_HOME=a.fixture_directory)
import fixture as f
nodes=[];jobs=[];talents=[];marker='Channels '+uuid.uuid4().hex[:8]
def cfg():return f.request('/api/config/channel-sources')
def save(name,parent=None,id=None,revision=None,expected=200):
 v=f.request('/api/config/channel-sources',{'id':id,'name':name,'parentId':parent,'expectedRevision':cfg()['revision'] if revision is None else revision},'PUT',expected=expected)
 if expected==200 and not id:nodes.append(v['id'])
 return v.get('id')
def delete(id,expected=200):return f.request('/api/config/channel-sources/'+id,{'expectedRevision':cfg()['revision']},'DELETE',expected=expected)
def job():
 v=f.request('/api/jobs',{'title':marker,'status':'open'},expected=201);jobs.append(v['id']);return v['id']
def talent():
 v=f.request('/api/talent',{'name':marker,'phoneE164':'channels-'+uuid.uuid4().hex,'availability':'open','resume':{'summary':marker,'skills':[],'experience':[],'education':[]}},expected=201);talents.append(v['id']);return v['id']
def create(t,j,**kw):return f.request('/api/applications',{'talentId':t,'jobId':j,**kw},expected=201)['id']
def get(id):return f.request('/api/applications/'+id)
def change(id,node,**kw):return f.request('/api/applications/'+id+'/channel-source',{'channelSourceId':node,'expectedUpdatedAt':get(id)['updatedAt'],**kw},'PATCH')
try:
 defaults={n['systemKey']:n['id'] for n in cfg()['nodes'] if n['systemKey']}
 f.check('Protected default identities',sorted(defaults),['other_job','talent_pool'])
 for id in defaults.values():delete(id,409)
 root=save(marker);child=save('Inbound',root);leaf=save('Referral',child);other=save(marker+' Other')
 t=talent();first=create(t,job());second=create(t,job(),sourceApplicationId=first);third=create(t,job());manual=create(t,job(),sourceApplicationId=second,channelSourceId=leaf)
 f.check('Pool creation defaults to Talent pool',get(first)['channelSource']['id'],defaults['talent_pool'])
 f.check('Selected Application context defaults to Other job',get(second)['channelSource']['id'],defaults['other_job'])
 f.check('Pool entry stays Talent pool even with existing Applications',get(third)['channelSource']['id'],defaults['talent_pool'])
 f.check('Explicit source overrides context default',get(manual)['channelSource']['fullPath'],[root,child,leaf])
 f.request('/api/applications',{'talentId':talent(),'jobId':job(),'sourceApplicationId':first},expected=400)
 f.request('/api/applications',{'talentId':t,'jobId':job(),'channelSourceId':str(uuid.uuid4())},expected=400)
 hidden_target=f.request('/api/jobs',{'title':marker,'status':'open'},role='unrelated',expected=201)['id'];jobs.append(hidden_target)
 f.request('/api/applications',{'talentId':t,'jobId':hidden_target,'sourceApplicationId':first},role='unrelated',expected=404)
 before=get(manual);change(manual,root)
 f.request('/api/applications/'+manual+'/channel-source',{'channelSourceId':leaf,'expectedUpdatedAt':before['updatedAt']},'PATCH',expected=409)
 change(manual,leaf)
 save('Moved',other,child)
 f.check('Move repairs all descendant Application paths',get(manual)['channelSource']['fullPath'],[other,child,leaf])
 save('Renamed',child,leaf)
 f.check('Rename repairs full breadcrumbs',get(manual)['channelSource']['label'],marker+' Other / Moved / Renamed')
 save('Invalid',leaf,other,expected=400);save('renamed',child,expected=400);delete(other,409);delete(leaf,409)
 stale=cfg()['revision'];save(marker+' Root',id=root);save('Lost edit',id=root,revision=stale,expected=409)
 for i in range(3):
  with ThreadPoolExecutor(max_workers=2) as e:
   fs=[e.submit(save,'Moved',root if i%2 else other,child),e.submit(change,manual,leaf)]
   for x in fs:x.result()
  n=next(n for n in cfg()['nodes'] if n['id']==leaf)
  f.check('Concurrent config/application retain canonical path '+str(i),get(manual)['channelSource']['fullPath'],n['fullPath'])
 f.sql('UPDATE applications SET channel_source=NULL WHERE id='+f.literal(first))
 f.check('Unknown historical attribution remains representable',get(first)['channelSource'],None)
 # A renamed default still resolves by code, never by display text.
 pool=next(n for n in cfg()['nodes'] if n['id']==defaults['talent_pool'])
 try:
  save('Renamed pool default',id=pool['id']);new=create(t,job());f.check('Renamed default keeps stable identity',get(new)['channelSource']['id'],pool['id'])
 finally:save(pool['name'],pool['parentId'],pool['id'])
 f.check('Source changes preserve stage and history',[get(manual)['stage'],len(get(manual)['stageHistory'])],['screening',1])
 print(json.dumps({'checks':f.CHECKS}))
except Exception as e:
 import traceback;traceback.print_exc()
 print(json.dumps({'checks':f.CHECKS,'error':str(e)}));raise SystemExit(1)
finally:
 for id in jobs:
  f.sql('DELETE FROM applications WHERE job_id='+f.literal(id)+'; DELETE FROM jobs WHERE id='+f.literal(id))
 for id in talents:f.sql('DELETE FROM talents WHERE id='+f.literal(id))
 for n in sorted((n for n in cfg()['nodes'] if n['id'] in nodes),key=lambda n:len(n['fullPath']),reverse=True):delete(n['id'])
