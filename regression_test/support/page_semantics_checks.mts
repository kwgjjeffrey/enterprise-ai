/** Run against an actually scaffolded consumer, including its injected SDK and copied controls. */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const root=resolve(process.argv[2]);
const load=(file:string)=>import(pathToFileURL(resolve(root,file)).href);
const {page}=await load('src/page.schema.ts');
const {compilePortablePage,object}=await load('node_modules/@recruitment/page/src/contracts/portable.ts');
const {accept,defaults}=await load('node_modules/@recruitment/page/src/contracts/contract.ts');
const {assertControls}=await load('node_modules/@recruitment/page/src/schema.ts');
const {connectQuery}=await load('node_modules/@recruitment/page/src/query.ts');
const {checkProject}=await load('node_modules/@recruitment/page/tooling/check_page_project.ts');
const tick=()=>new Promise(resolve=>setImmediate(resolve));

test('generated Agent semantics preserve business meanings and exclude rendering details',()=>{
 const semantic=compilePortablePage(page);
 assert.equal(semantic.params.minExperience.description,page.views.main.params.properties.minExperience.description);
 assert.equal(semantic.params.minExperience.range.max,60);assert.match(semantic.params.page.clearing,/restores 1/);
 assert.equal(semantic.params.q.default,undefined);assert.match(semantic.params.q.format,/120/);
 assert.equal(semantic.returns['items[].id'],'Talent identifier.');
 assert(!JSON.stringify(semantic).includes('widget'));
 assert(!JSON.stringify(semantic).includes('placeholder'));
});
test('unsupported runner capabilities fail instead of publishing imaginary actions',()=>{
 const changed=structuredClone(page);changed.views.main.actions={save:{description:'Save.'}};
 assert.throws(()=>compilePortablePage(changed),/not supported/);
});
test('missing nested field meanings, invalid defaults and unknown reset references fail',()=>{
 const changed=structuredClone(page);changed.views.main.returns.properties.items.items.properties.name.description='';
 assert.throws(()=>compilePortablePage(changed),/returns.items\[\].name/);
 const badDefault=structuredClone(page);badDefault.views.main.params.properties.page.default=0;
 assert.throws(()=>compilePortablePage(badDefault),/must be >= 1/);
 const badReset=structuredClone(page);badReset.views.main.resetOnChange=['typo'];
 assert.throws(()=>compilePortablePage(badReset),/Unknown parameter reference/);
});
test('unsupported widgets/options and choice drift fail without a text fallback',()=>{
 const changed=structuredClone(page.views.main.params);
 changed.properties.q.ui.widget='date';assert.throws(()=>assertControls(changed),/No portable control/);
 changed.properties.q.ui.widget='search';changed.properties.q.ui.optionsFrom='unknown';assert.throws(()=>assertControls(changed),/Dynamic options/);
 const badChoices=structuredClone(page.views.main.params);badChoices.properties.availability.ui.options=[{value:'wrong',label:'Wrong'}];
 assert.throws(()=>assertControls(badChoices),/match the enum/);
});
test('human/Agent changes keep one atomic filter state and reset pagination',()=>{
 const view=page.views.main,current={...defaults(view),page:3};
 const next=accept(view,current,{q:'Amara',availability:'open'});assert.equal(next.page,1);
 assert.equal(next.availability,'open');assert.equal(current.page,3);
 assert.throws(()=>accept(view,current,{q:'changed',minExperience:61}),/Invalid page parameter/);
 assert.equal(current.q,'');assert.equal(accept(view,next,{q:null}).q,'');
});
test('request races, failure/retry and unmount never publish stale data',async()=>{
 const view={params:object('Search.',{q:{type:'string',description:'Search term.',default:''}}),returns:object('Result.',{answer:{type:'string',description:'Loaded answer.'}})};
 let params=defaults(view),subscribers=new Set<()=>void>(),provided:object[]=[],failed:string[]=[];
 const states:any[]=[],requests:any[]=[];
 const context={get params(){return params},schema:view,pending(){},provide(value:object){provided.push(value)},fail(message:string){failed.push(message)},subscribe(fn:()=>void){subscribers.add(fn);return()=>subscribers.delete(fn)}};
 const connection=connectQuery(context,()=>new Promise((resolve,reject)=>requests.push({resolve,reject})),(value:any)=>states.push(value));
 await tick();params={q:'new'};subscribers.forEach(fn=>fn());await tick();
 requests[0].resolve({answer:'old'});await tick();assert.equal(provided.length,0);
 requests[1].resolve({answer:'current',private:'excluded'});await tick();assert.deepEqual(provided,[{answer:'current'}]);assert.deepEqual(states.at(-1).data,provided[0]);
 connection.retry();await tick();assert.equal(states.at(-1).data,undefined);
 requests[2].reject(new Error('API unavailable'));await tick();assert.equal(states.at(-1).data,undefined);assert.deepEqual(failed,['API unavailable']);
 connection.retry();await tick();requests[3].resolve({wrong:'shape'});await tick();assert.match(failed.at(-1)!,/answer/);assert.equal(provided.length,1);
 connection.retry();await tick();requests[4].resolve({answer:'recovered'});await tick();assert.equal(states.at(-1).data.answer,'recovered');
 connection.retry();await tick();connection.dispose();requests[5].resolve({answer:'after unmount'});await tick();assert.equal(provided.length,2);assert.equal(subscribers.size,0);
});
test('consumer check gates raw controls and unreviewed copied-component changes',async()=>{
 const fixture=resolve(root,'src/gate-fixture.tsx');
 try{
  writeFileSync(fixture,'export const bad=()=> <input type="date"/>;');
  await assert.rejects(()=>checkProject(root),/native temporal/);
  writeFileSync(fixture,'export const bad=()=> <select/>;');
  await assert.rejects(()=>checkProject(root),/raw <select>/);
 }finally{unlinkSync(fixture);}
 const target=resolve(root,'node_modules/@recruitment/page/src/select.tsx'),source=readFileSync(target,'utf8');
 try{writeFileSync(target,source+'\n// changed\n');await assert.rejects(()=>checkProject(root),/provenance/);}
 finally{writeFileSync(target,source);}
 await checkProject(root);
});
