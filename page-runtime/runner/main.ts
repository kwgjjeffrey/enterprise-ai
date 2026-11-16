import {createInstance} from '@module-federation/enhanced/runtime';
import {accept,defaults,provide,readParams,queryFor} from '../contracts/contract';
type PageRequest={asset_path:string;view:string;method:string;params:Record<string,unknown>;target:{handler:string;route:string;origin:string}};
type PageResult=Record<string,unknown>;
const status=document.getElementById('runner-status')!;
const asset=decodeURIComponent(location.pathname.replace(/^\/pages\//,''));
const instance=crypto.randomUUID();
let socket:WebSocket|undefined,disposed=false;
async function json(path:string,init?:RequestInit){const response=await fetch(path,{credentials:'same-origin',...init});const data=await response.json();if(!response.ok)throw new Error(data.message??`HTTP ${response.status}`);return data}
async function start(){
 const config=await json('/api/pages/open?asset_path='+encodeURIComponent(asset));
 const page=config.page,view=page.views.main;
 document.title=page.display_name??'User page';
 let params=readParams(view,new URLSearchParams(location.search)),state:object|undefined,failure='',pending=true,revision=0,busy=false;
 const subscribers=new Set<(params:any)=>void>();
 function update(patch:any){const next=accept(view,params,patch);params=next;state=undefined;failure='';pending=true;revision++;history.replaceState(null,'',location.pathname+(queryFor(view,params).size?'?'+queryFor(view,params):'')+location.hash);subscribers.forEach(fn=>fn(params));if(window.parent!==window)window.parent.postMessage({type:'page.params',asset_path:asset,query:queryFor(view,params).toString()},location.origin);return params}
 async function invoke(request:PageRequest):Promise<PageResult>{
  if(request.asset_path!==asset||request.target.handler!=='mf-page'||request.view!=='main'||request.target.route!==page.invocation.route||request.target.origin!==location.origin)return {ok:false,error:{code:'INVALID_TARGET',message:'This runner does not own the requested page.'}};
  if(busy)return {ok:false,error:{code:'PAGE_BUSY',message:'This page is processing another request.'}};
  busy=true;
  try{if(request.params.section!==undefined&&request.params.section!=='main')throw new Error('Unknown page section.');const {section,...patch}=request.params;if(request.method!=='get_state')update(patch);const expected=revision;const end=Date.now()+10000;while(pending&&Date.now()<end)await new Promise(resolve=>setTimeout(resolve,25));if(expected!==revision)throw new Error('The page changed during this request.');if(pending)throw new Error('The API result did not finish loading.');if(failure)throw new Error(failure);if(!state)throw new Error('The page has no observed state.');return {ok:true,asset_path:asset,view:'main',phase:'observed',params,state:provide(view,state)}}catch(e){return {ok:false,error:{code:'PAGE_ERROR',message:(e as Error).message}}}finally{busy=false}
 }
 const context={params,schema:view,accept:update,subscribe(fn:(p:any)=>void){subscribers.add(fn);return()=>subscribers.delete(fn)},pending(){pending=true;state=undefined},provide(value:object){state=provide(view,value);pending=false;failure=''},fail(message:string){failure=message;pending=false},async api(asset_path:string,values:object){const request={operation:'action.function',asset_path,params:values};return (await json('/api/pages/invoke',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(request)})).data}};
 const manifest=await json(config.manifest),remoteName=manifest.name;
 const mf=createInstance({name:'page_runner_'+instance.replaceAll('-',''),remotes:[{name:remoteName,entry:new URL(config.manifest,location.origin).href,type:'module'}]});
 const remote=await mf.loadRemote<{mount:(element:HTMLElement,context:any)=>()=>void}>(remoteName+'/Page');
 if(!remote?.mount)throw new Error('This MF module does not export mount().');
 const unmount=remote.mount(document.getElementById('page')!,context);
 const embedded=window.parent!==window;
 if(embedded){const receive=async(event:MessageEvent)=>{if(event.origin!==location.origin||event.source!==window.parent||event.data?.type!=='page.invoke')return;const result=await invoke(event.data.request);window.parent.postMessage({type:'page.result',requestId:event.data.requestId,result},location.origin)};window.addEventListener('message',receive);window.parent.postMessage({type:'page.ready',asset_path:asset},location.origin);status.hidden=true;window.addEventListener('pagehide',()=>{window.removeEventListener('message',receive);unmount()},{once:true});return}
 const session=await json('/api/auth/session');
 const userId=session.user?.id;
 function connect(){if(disposed)return;const url=new URL(config.daemonUrl??'ws://127.0.0.1:4184/api/pages');url.searchParams.set('asset_path',asset);url.searchParams.set('tabId',instance);if(userId)url.searchParams.set('userId',userId);socket=new WebSocket(url);socket.onopen=()=>{status.textContent='Connecting agent…'};socket.onmessage=async({data})=>{const event=JSON.parse(data);if(event.type==='page.ready')status.textContent='Agent connected · Instance '+instance;if(event.type==='page.invoke'){const result=await invoke(event.request);socket?.send(JSON.stringify({type:'page.result',requestId:event.requestId,result}))}};socket.onclose=()=>{status.textContent='Page ready · Start Recruitment Superpower to connect your agent';setTimeout(connect,2000)};socket.onerror=()=>{status.textContent='Page ready · Agent connection unavailable'}}
 connect();window.addEventListener('pagehide',()=>{disposed=true;socket?.close();unmount()},{once:true});
 (window as any).__pageRunner={instance,asset,buildId:config.buildId,invoke};
}
start().catch(error=>{status.textContent=error.message;if(error.message.includes('Sign in')){const link=document.createElement('a');link.href='/api/auth/google/login?returnTo='+encodeURIComponent(location.pathname+location.search);link.textContent=' Sign in';status.append(link)}});
