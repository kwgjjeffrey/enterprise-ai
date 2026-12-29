import {strict as assert}from'node:assert';
import {test}from'node:test';
import{accept,defaults,readParams,queryFor,assertSubmission,observe}from'../src/lib/pages/contract';
import{pages,pageRoutes}from'../src/lib/pages/catalog';
import{pagePublications}from'../src/lib/pages/publication';
import{talentListPage,talentCreatePage,candidatePage}from'../src/features/talent/schema';
import{jobDetailPage}from'../src/features/job/schema';
import{createPageBridge,bindingKey,describePage,describeAgentPage,type PageRequest}from'../src/features/chat/page-bridge';
import{pageUrl}from'../src/lib/pages/navigation';
const id='11111111-1111-4111-8111-111111111111',app='22222222-2222-4222-8222-222222222222';
Object.defineProperty(globalThis,'window',{configurable:true,value:{location:{origin:'https://app.example',pathname:'/recruitment/talent',search:''},setTimeout,clearTimeout}});
test('manual and Agent filters share validation, resets and URL state',()=>{
 const view=talentListPage.views.main,initial=readParams(view,new URLSearchParams('location=London%2C+UK&page=3'));
 const result=accept(view,initial,{availability:'open',minExperience:7});assert.equal(result.page,1);assert.equal(result.location,'London, UK');assert.deepEqual(readParams(view,queryFor(view,result)),result);
 for(const patch of [{status:'open'},{availability:'invented'},{page:1.5},{minExperience:'7'},{q:'x'.repeat(121)}])assert.throws(()=>accept(view,result,patch));
 assert.equal(accept(view,result,{availability:null}).availability,null);assert.equal(accept(view,result,{page:2}).page,2);
});
test('form submission stays explicit and nested patches remain atomic',()=>{
 const view=talentCreatePage.views.main,draft=accept(view,defaults(view),{name:'Candidate',phoneE164:'13800000000',tags:['Referral'],resume:{summary:'',skills:[],experience:[],education:[]}});
 assert.equal(queryFor(view,draft).size,0);assert.doesNotThrow(()=>assertSubmission(view,draft));assert.throws(()=>assertSubmission(view,defaults(view)));assert.throws(()=>accept(view,draft,{resume:{invented:true}}));assert.equal(draft.name,'Candidate');
});
test('partial resume edits preserve omitted sections and array clearing remains explicit',()=>{
 const view=talentCreatePage.views.main;
 const initial=accept(view,defaults(view),{name:'Candidate',phoneE164:'13800000000',tags:['Referral'],resume:{summary:'Original',skills:['Rust'],experience:[{company:'Existing employer',role:'Engineer',start:'2020-01',end:null,description:'Existing work'}],education:[]}});
 const changed=accept(view,initial,{resume:{summary:'Updated summary'}});
 assert.equal((changed.resume as any).summary,'Updated summary');
 assert.deepEqual((changed.resume as any).experience,(initial.resume as any).experience);
 assert.deepEqual((changed.resume as any).skills,['Rust']);assert.deepEqual(changed.tags,['Referral']);
 assert.equal((initial.resume as any).summary,'Original');
 const cleared=accept(view,changed,{resume:{skills:[]}});
 assert.deepEqual((cleared.resume as any).skills,[]);assert.deepEqual((cleared.resume as any).experience,(initial.resume as any).experience);
 assert.throws(()=>accept(view,changed,{name:'Must not apply',resume:{invented:true}}));assert.equal(changed.name,'Candidate');
 assert.throws(()=>accept(view,changed,{resume:JSON.parse('{"__proto__":{"unexpected":true}}')}));
 const minimal=accept(view,defaults(view),{name:'New Candidate',phoneE164:'13800000001',resume:{summary:'Only requested field'}});
 assert.doesNotThrow(()=>assertSubmission(view,minimal));assert.deepEqual((minimal.resume as any).experience,[]);
});
test('real pages have separate identities while profile tabs and action editors stay distinct',()=>{
 const cases=[['/recruitment/talent','',talentListPage.asset_path,'main',undefined],['/recruitment/talent/new','',talentCreatePage.asset_path,'main',undefined],[`/recruitment/talent/${id}`,'',candidatePage.asset_path,'resume',undefined],[`/recruitment/applications/${app}/talent/${id}`,'?tab=test',candidatePage.asset_path,'test',undefined],[`/recruitment/applications/${app}/talent/${id}`,'?tab=interview&editor=interview',candidatePage.asset_path,'interview','record_feedback'],[`/recruitment/jobs/${id}`,'?panel=add_candidate',jobDetailPage.asset_path,'main','add_candidate']]as const;
 for(const [path,query,asset,view,editor]of cases){const found=describePage(path,query);assert.equal(found.asset_path,asset,path+query);assert.equal(found.view,view);assert.equal(found.editor,editor);}
 assert(!Object.hasOwn(candidatePage.views,'record_test'));assert(Object.hasOwn(candidatePage.editors!,'record_test'));assert(pageRoutes.some(route=>route.path==='/recruitment/jobs/:id'));
});
test('business pages own their sections; outputs are concise meanings and forms are pages',()=>{
 const files=pagePublications(candidatePage),talent=files['recruitment/talent/detail']as any,application=files['recruitment/applications/detail']as any;
 assert.deepEqual(Object.keys(talent.sections),['resume','notes']);assert(!files['recruitment/talent/detail/test']);
 assert(!Object.keys(talent.sections.resume.returns).some(key=>key.startsWith('application.')));assert(!talent.sections.resume.description.includes('change_stage'));
 assert.deepEqual(Object.keys(application.sections),['resume','resume_evaluation','test','interview','offer']);
 assert(application.params.applicationId);assert(application.params.section.values.some((choice:any)=>choice.value==='test'));
 const returns=application.sections.test.returns;assert.equal(typeof returns['items[].score'],'string');assert(!('items[].applicationId'in returns));assert(!('items[].kind'in returns));
 const form=files['recruitment/applications/detail/forms/record_test']as any;assert(form.params.score);assert.equal(form.parent.asset_path,'recruitment/applications/detail');
 const list=pagePublications(talentListPage)[talentListPage.asset_path]as any;assert.equal(typeof list.returns['items[].education[].school'],'string');assert.match(list.params.location.choices,/Invoke this page/);
 for(const page of pages)if(!page.browser_only)for(const doc of Object.values(pagePublications(page))){const json=JSON.stringify(doc);for(const key of ['display_name','views','maxLength','pattern','additionalProperties','stageHistory'])assert(!json.includes('"'+key+'"'));}
 assert.equal(describeAgentPage(`/recruitment/applications/${app}/talent/${id}`,'?tab=test').asset_path,'recruitment/applications/detail');
 assert.equal(describeAgentPage(`/recruitment/talent/${id}`,'?tab=notes').asset_path,'recruitment/talent/detail');
});
test('actions reuse actual controlled drafts and expose feedback separately',()=>{
 const form=candidatePage.editors!.record_test.form,values={...defaults(form),id,applicationId:app,score:81};
 const result=observe(candidatePage,'record_test',{values,pending:false,error:'',options:{}});assert.equal((result.state as any).values.score,81);assert.equal('pending'in result.state,false);assert.deepEqual(result.feedback,{busy:false,error:''});
 assert(pageUrl(candidatePage,'record_test',{id,applicationId:app}).includes('editor=test'));
});
test('explicit asset, action owner, real route and originating tab are checked independently',async()=>{
 const bridge=createPageBridge(()=>{});
 const request:PageRequest={asset_path:'recruitment/applications/detail/forms/record_test',view:'test',method:'apply_params',params:{id,applicationId:app,action:'record_test',submit:false},target:{origin:'https://app.example',route:'/recruitment/applications/:applicationId/talent/:id',handler:candidatePage.invocation.handler}};
 let seen:any;
 bridge.register(bindingKey(candidatePage.asset_path,'record_test',`/recruitment/applications/${app}/talent/${id}`),message=>{seen=message;return{ok:true,asset_path:candidatePage.asset_path,view:'test',params:{},state:{values:{status:'passed',score:81}}};});
 const result=await bridge.invoke(request);assert(result.ok);assert.equal(result.asset_path,request.asset_path);assert.equal(seen.editor,'record_test');assert.equal((await bridge.invoke({...request,view:'offer'})).ok,false);assert.equal((await bridge.invoke({...request,asset_path:'recruitment/talent/detail'})).ok,false);assert.equal((await bridge.invoke({...request,target:{...request.target,origin:'https://foreign.example'}})).ok,false);
});
test('Talent observations expose explicit menu edits while keeping selected-Application identity private',async()=>{
 const previous={...window.location};Object.assign(window.location,{pathname:`/recruitment/talent/${id}`,search:''});
 const bridge=createPageBridge(()=>{});
 const request:PageRequest={asset_path:candidatePage.asset_path,view:'resume',method:'get_state',params:{},target:{origin:'https://app.example',route:'/recruitment/talent/:id',handler:candidatePage.invocation.handler}};
 const record={name:'Candidate',phoneE164:'+15550000000',email:null,location:'London',availability:'open',tags:[],headline:'Engineer',company:'Company',experienceYears:8,resume:{summary:'',skills:[],experience:[],education:[]}};
 bridge.register(bindingKey(candidatePage.asset_path,'resume',`/recruitment/talent/${id}`),()=>({ok:true,asset_path:candidatePage.asset_path,view:'resume',params:{id,applicationId:'',stage:'screening'},state:{record,application:null,editingApplication:null,activityCounts:null,activityCountError:"",applications:[]}}));
 const result=await bridge.invoke(request);assert(result.ok);assert.deepEqual(result.params,{id,stage:"screening"});assert(!Object.hasOwn(result.state!,'application'));assert.equal(result.state!.editingApplication,null);
 const current=describeAgentPage(`/recruitment/talent/${id}`,'');assert(!Object.hasOwn(current.params,'stage'));assert(!Object.hasOwn(current.params,'editApplicationId'));assert(!Object.hasOwn(current.params,'applicationId'));
 Object.assign(window.location,{pathname:previous.pathname,search:previous.search});
});

test('optional hidden list filters are not published as required record locators',()=>{
 const applicationList=pages.find(page=>page.asset_path==='recruitment/applications/list')!;
 const list=pagePublications(applicationList)[applicationList.asset_path]as any;
 assert.equal(list.requires,undefined);assert(list.params.talentId);assert(list.params.jobId);
 const application=pagePublications(candidatePage)['recruitment/applications/detail']as any;
 assert.deepEqual(application.requires,['id','applicationId']);
 const form=pagePublications(candidatePage)['recruitment/applications/detail/forms/record_test']as any;
 assert(form.requires.includes('id'));assert(form.requires.includes('applicationId'));
});

test('semantic previews preserve SQL precision in the shared Agent observation',async()=>{
 const {semanticsPage}=await import('../src/features/semantics/schema');
 const {parsePreview,displayCell}=await import('../src/features/semantics/preview');
 const preview=parsePreview('{"columns":[{"name":"n","type":"INT8"},{"name":"amount","type":"NUMERIC"},{"name":"details","type":"JSONB"}],"rows":[[9223372036854775807,12345678901234567890.123456789,{"n":9223372036854775807}]],"rowCount":1,"limit":200,"truncated":false}');
 const rows=preview.rows.map(row=>row.map(displayCell));
 assert.deepEqual(rows,[['9223372036854775807','12345678901234567890.123456789','{"n":9223372036854775807}']]);
 const output=observe(semanticsPage,'main',{items:[],personalDirectory:'users/test-owner/tables',personalTables:[],expandedFolders:['recruitment','recruitment/tables'],selectedAssetPath:'recruitment/tables/jobs',definition:'{}',previewColumns:preview.columns,previewRows:rows,previewStatus:'ready',previewError:''});
 assert.deepEqual((output.state as any).previewRows,rows);
 const view=semanticsPage.views.main,params=accept(view,defaults(view),{asset:'recruitment/tables/jobs',tab:'data',type:'table'});
 assert.deepEqual(readParams(view,queryFor(view,params)),params);
 assert.equal(describePage('/semantics','').asset_path,'recruitment/semantics');
});


test('asset search preserves folders and distinguishes files from same-name directories',async()=>{
 const {resourceTree,ancestors}=await import('../src/features/semantics/tree');
 const tree=resourceTree([{asset_path:'recruitment/jobs/detail',type:'page'},{asset_path:'recruitment/jobs/detail/forms/add_candidate',type:'page'},{asset_path:'users/one/tables/source',type:'table'}]);
 const jobs=tree[0].children?.find(node=>node.key==='dir:recruitment/jobs');
 assert.deepEqual(jobs?.children?.map(node=>node.key),['dir:recruitment/jobs/detail','recruitment/jobs/detail']);
 assert.equal(jobs?.children?.[1].title,'detail.yaml');
 assert.equal(jobs?.children?.[1]['aria-level'],3);
 assert.equal(jobs?.children?.[0]['aria-posinset'],1);
 assert.deepEqual(ancestors('users/one/tables/source'),['dir:users','dir:users/one','dir:users/one/tables']);
 const filtered=resourceTree([{asset_path:'recruitment/api/user-tables/create',type:'function'}]);
 assert.equal(filtered[0].children?.[0].key,'dir:recruitment/api');
 assert.equal(filtered[0].children?.[0].children?.[0].key,'dir:recruitment/api/user-tables');
});

test('reading an existing Application alias preserves its mounted menu draft',async()=>{
 const previous={...window.location};Object.assign(window.location,{pathname:`/recruitment/applications/${app}/talent/${id}`,search:''});
 const opened:string[]=[];const bridge=createPageBridge(path=>opened.push(path));let reads=0;
 const request:PageRequest={asset_path:'recruitment/applications/detail',view:'resume',method:'get_state',params:{},target:{origin:'https://app.example',route:'/recruitment/talent/:id',handler:candidatePage.invocation.handler}};
 bridge.register(bindingKey(candidatePage.asset_path,'resume',window.location.pathname),()=>{reads++;return {ok:false,error:{code:'EXISTING_DRAFT',message:'The existing mounted controller handled this read.'}};});
 try{const result=await bridge.invoke(request);assert.equal(result.error?.code,'EXISTING_DRAFT');assert.equal(reads,1);assert.deepEqual(opened,[]);}
 finally{Object.assign(window.location,{pathname:previous.pathname,search:previous.search});}
});

import { canonicalRecruitmentPath } from "../src/lib/recruitment-route";
test("recruiting bookmarks are distinct from task files", () => {
  assert.equal(canonicalRecruitmentPath("/talent/person/applications/app",""),"/recruitment/talent/person/applications/app");
  assert.equal(canonicalRecruitmentPath("/tasks","?type=interview"),"/recruitment/tasks");
  assert.equal(canonicalRecruitmentPath("/tasks/doc","?task=id"),null);
  assert.equal(canonicalRecruitmentPath("/tasks",""),null);
  assert.equal(canonicalRecruitmentPath("/interviews/a",""),"/recruitment/interviews/a");
  assert.equal(canonicalRecruitmentPath("/recruitment/",""),"/recruitment/talent");
});
