import { WorkspaceSkeleton } from "@/components/workspace-skeleton";
import {useEffect,useRef,useState,useMemo} from 'react';
import {useLocation,useNavigate} from 'react-router-dom';
import {request} from '@/lib/api';
import {bindingKey,usePageBridge,type PageResult} from '../chat/page-bridge';
export function PortablePage(){
 const {pathname}=useLocation(),asset=decodeURIComponent(pathname.replace(/^\/mf\//,''));
 const frame=useRef<HTMLIFrameElement>(null),bridge=usePageBridge(),[ready,setReady]=useState(false);
 const [loadedAsset,setLoadedAsset]=useState<string>();
 const navigate=useNavigate(),source=useMemo(()=>'/pages/'+asset+window.location.search,[asset]);
 useEffect(()=>{
  if(!/^users\/[0-9a-f]{8}-[0-9a-f-]{27}\//.test(asset))return;
  let disposed=false;
  request<{assetPath:string}>('/api/pages/open?asset_path='+encodeURIComponent(asset)).then(page=>{
   if(!disposed&&page.assetPath!==asset)navigate('/mf/'+page.assetPath+window.location.search+window.location.hash,{replace:true});
  }).catch(()=>{});
  return()=>{disposed=true};
 },[asset,navigate]);
 useEffect(()=>{
  setReady(false);const pending=new Map<string,(result:PageResult)=>void>();let unregister:(()=>void)|undefined;
  const listener=(event:MessageEvent)=>{
   if(event.origin!==location.origin||event.source!==frame.current?.contentWindow)return;
   // The runner sends a query string, never a route. Keep the asset and iframe
   // document stable when controls update parameters.
   if(event.data?.type==='page.params'&&event.data.asset_path===asset&&typeof event.data.query==='string')navigate({pathname,search:event.data.query?'?'+event.data.query:'',hash:window.location.hash},{replace:true});
   if(event.data?.type==='page.ready'&&event.data.asset_path===asset){setReady(true);unregister?.();unregister=bridge?.register(bindingKey(asset,'main',pathname),request=>new Promise(resolve=>{const id=crypto.randomUUID();pending.set(id,resolve);frame.current?.contentWindow?.postMessage({type:'page.invoke',requestId:id,request},location.origin)}))}
   if(event.data?.type==='page.result'){pending.get(event.data.requestId)?.(event.data.result);pending.delete(event.data.requestId)}
  };
  window.addEventListener('message',listener);return()=>{window.removeEventListener('message',listener);unregister?.();pending.forEach(resolve=>resolve({ok:false,error:{code:'PAGE_CLOSED',message:'The page was closed.'}}))}
 },[asset,pathname,bridge,navigate]);
 return <section aria-busy={!ready} style={{position:'relative',height:'100%',display:'flex',flexDirection:'column'}}>{loadedAsset!==asset&&<div className="absolute inset-x-0 z-10 bg-background"><WorkspaceSkeleton label="Opening page" variant="table"/></div>}<iframe key={asset} ref={frame} title="User page" src={source} onLoad={()=>setLoadedAsset(asset)} style={{border:0,width:'100%',flex:1,minHeight:'75vh'}}/></section>
}
