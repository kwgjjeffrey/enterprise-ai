import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPageBridge, bindingKey, type PageRequest } from '../src/features/chat/page-bridge';
import { pages } from '../src/lib/pages/catalog';

const id='11111111-1111-4111-8111-111111111111',applicationId='22222222-2222-4222-8222-222222222222';
Object.defineProperty(globalThis,'window',{configurable:true,value:{location:{origin:'https://app.example',pathname:'/recruitment/talent',search:''},setTimeout,clearTimeout}});
const profile=pages.find(page=>page.asset_path==='recruitment/talent/detail')!;
test('a read uses the visible section and current route identifiers without supplied params',async()=>{
 Object.assign(window.location,{pathname:`/recruitment/applications/${applicationId}/talent/${id}`,search:'?tab=interview'});
 const opened:string[]=[],bridge=createPageBridge(path=>opened.push(path));let seen:PageRequest|undefined;
 bridge.register(bindingKey(profile.asset_path,'interview',window.location.pathname),request=>{seen=request;return {ok:false,error:{code:'READ_VISIBLE_SECTION',message:'Observed the existing interview controller.'}};});
 const result=await bridge.invoke({asset_path:'recruitment/applications/detail',view:'resume',method:'get_state',params:{},target:{origin:window.location.origin,route:'/recruitment/talent/:id',handler:profile.invocation.handler}});
 assert.equal(result.ok,false);assert.equal(result.error?.code,'READ_VISIBLE_SECTION');assert.equal(seen?.view,'interview');assert.deepEqual(seen?.params,{});assert.deepEqual(opened,[]);
});
test('reading a closed page returns an error and never navigates there',async()=>{
 Object.assign(window.location,{pathname:'/recruitment/talent',search:'?q=existing'});
 const opened:string[]=[],bridge=createPageBridge(path=>opened.push(path));
 const result=await bridge.invoke({asset_path:'recruitment/jobs/list',view:'main',method:'get_state',params:{},target:{origin:window.location.origin,route:'/recruitment/jobs',handler:'recruitment/jobs/list'}});
 assert.equal(result.error?.code,'PAGE_NOT_ACTIVE');assert.deepEqual(opened,[]);assert.equal(window.location.search,'?q=existing');
});
test('a form read reaches the mounted draft without action parameters or submission',async()=>{
 Object.assign(window.location,{pathname:`/recruitment/applications/${applicationId}/talent/${id}`,search:'?tab=test&editor=test'});
 const opened:string[]=[],bridge=createPageBridge(path=>opened.push(path));let seen:PageRequest|undefined;
 bridge.register(bindingKey(profile.asset_path,'record_test',window.location.pathname),request=>{seen=request;return {ok:false,error:{code:'READ_DRAFT',message:'Observed the visible draft.'}};});
 const result=await bridge.invoke({asset_path:'recruitment/applications/detail/forms/record_test',view:'test',method:'get_state',params:{action:'record_test',submit:false},target:{origin:window.location.origin,route:'/recruitment/applications/:applicationId/talent/:id',handler:profile.invocation.handler}});
 assert.equal(result.error?.code,'READ_DRAFT');assert.deepEqual(seen?.params,{});assert.equal(seen?.editor,'record_test');assert.equal(seen?.method,'get_state');assert.deepEqual(opened,[]);
});
