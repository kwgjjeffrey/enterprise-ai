import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {pathToFileURL} from 'node:url';
const project=path.resolve(process.argv[2]),home=path.resolve(process.argv[3]);const load=(file:string)=>import(pathToFileURL(path.join(project,file)).href);
const {report}=await load('src/page.viz.ts'),{page}=await load('src/page.schema.ts');
const {compileMetricReport,decodeMetricReport}=await load('node_modules/@recruitment/page/src/viz/metric-query.ts');
const {defaults,accept,provide}=await load('node_modules/@recruitment/page/src/contracts/contract.ts');
const fixture=JSON.parse(fs.readFileSync(path.join(home,'funnel-fixture.json'),'utf8')),bindings=JSON.parse(fs.readFileSync(path.join(home,'bindings.json'),'utf8'));
const checks:any[]=[];const check=(name:string,actual:any,expected:any)=>{checks.push({name,actual,expected});assert.deepEqual(actual,expected,name);};
async function query(patch:Record<string,unknown>={}){const params={...defaults(page.views.main),period:'all',...patch};const response=await fetch(bindings.origin+'/api/sql/query',{method:'POST',headers:{'Content-Type':'application/json',Origin:bindings.origin,Cookie:'ats-session='+bindings.people.owner.session},body:JSON.stringify({sql:compileMetricReport(report,params)})});const body=await response.json();assert.equal(response.status,200,JSON.stringify(body));check('Sorted matrix retains the SQL row boundary',[body.rowCount,body.truncated],[1,false]);const state=decodeMetricReport(report,Object.fromEntries(body.columns.map((c:any,i:number)=>[c.name,body.rows[0][i]])));provide(page.views.main,state);return state;}
let error;
try{
 const desc=await query({sortMetric:'new_application',sortDirection:'desc'}),descNext=await query({sortMetric:'new_application',sortDirection:'desc',groupPage:1});
 check('All groups exist beyond one page',[desc.groupTotal,desc.groups.length,descNext.groups.length],[28,25,3]);
 check('Descending uses the whole dataset before LIMIT',[desc.groups[0].key,desc.groups[0].counts.new_application],[fixture.primary.jobId,31]);
 check('No groups repeat across sorted pages',new Set([...desc.groups,...descNext.groups].map(g=>g.key)).size,28);
 const asc=await query({sortMetric:'new_application',sortDirection:'asc'}),ascNext=await query({sortMetric:'new_application',sortDirection:'asc',groupPage:1});
 check('Ascending page one contains the smallest groups',asc.groups.map(g=>g.counts.new_application),Array(25).fill(1));
 check('Largest ascending group is on the last page',ascNext.groups.at(-1).key,fixture.primary.jobId);
 check('Heatmap uses global group maxima on both pages',[desc.columnMax.new_application,descNext.columnMax.new_application,asc.columnMax.new_application,ascNext.columnMax.new_application],[31,31,31,31]);
 check('Heatmap columns have independent maxima',[desc.columnMax.interview_1_completed,desc.columnMax.interview_4_passed],[1,0]);
 check('Sum is not used as the heatmap maximum',[desc.totals.find(m=>m.metric==='new_application').count,desc.columnMax.new_application],[58,31]);
 check('Sorting does not change aggregate counts',asc.totals,desc.totals);
 const baseline=await query();const restored=await query({sortMetric:'',sortDirection:'desc'});check('Clearing sort restores stable group order',restored.groups.map(g=>g.key),baseline.groups.map(g=>g.key));
 check('Tied sort rows have deterministic order',asc.groups.map(g=>g.key),[...asc.groups.map(g=>g.key)].sort());
 const p=defaults(page.views.main),paged=accept(page.views.main,p,{groupPage:1,metricKey:'new_application'}),sorted=accept(page.views.main,paged,{sortMetric:'new_application',sortDirection:'desc'});
 check('Sorting resets pagination and open drilldown',[sorted.groupPage,sorted.metricKey],[0,'']);
 assert.throws(()=>accept(page.views.main,p,{sortMetric:'not_a_metric'}));check('Unknown Agent metric is rejected atomically',p.sortMetric,'');
 assert.throws(()=>compileMetricReport(report,{...p,sortDirection:'DESC; DROP TABLE jobs'}));check('Sort directions never become arbitrary SQL',true,true);
 const zero=await query({filter_job:'no-such-job',sortMetric:'new_application',sortDirection:'asc'});check('Empty heatmap columns have zero maxima',Object.values(zero.columnMax),Array(15).fill(0));
}catch(e){error=String(e);}console.log(JSON.stringify({checks,...(error?{error}:{})}));if(error)process.exitCode=1;
