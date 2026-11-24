import { WorkspaceSkeleton } from "@/components/workspace-skeleton";
import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {useLocation,useNavigate} from 'react-router-dom';
import {bindingKey,usePageBridge,type PageResult} from '../chat/page-bridge';

export function PortablePage({active}: {active: boolean}) {
  const location = useLocation();
  const navigate = useNavigate();
  const bridge = usePageBridge();
  const frame = useRef<HTMLIFrameElement>(null);
  const activeRef = useRef(active);
  const pending = useRef(new Map<string, (result: PageResult) => void>());
  const [document, setDocument] = useState<{path: string; search: string}>();
  const [loaded, setLoaded] = useState('');
  const [ready, setReady] = useState('');

  if (active && document?.path !== location.pathname) {
    setDocument({path:location.pathname,search:location.search});
    setLoaded('');
    setReady('');
  }

  const pathname = document?.path ?? '';
  const asset = decodeURIComponent(pathname.replace(/^\/mf\//,''));
  useLayoutEffect(() => { activeRef.current = active; }, [active]);
  useLayoutEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== frame.current?.contentWindow) return;
      const message = event.data;
      if (message?.type === 'page.result') {
        pending.current.get(message.requestId)?.(message.result);
        pending.current.delete(message.requestId);
      }
      if (message?.asset_path !== asset) return;
      if (message.type === 'page.ready') setReady(asset);
      if (activeRef.current && message.type === 'page.params' && typeof message.query === 'string') {
        navigate({pathname,search:message.query ? '?' + message.query : '',hash:window.location.hash},{replace:true});
      }
      if (activeRef.current && message.type === 'page.canonical' && typeof message.canonical === 'string'
        && /^users\/[a-z0-9_-]+\/pages\/[a-z0-9_-]+$/.test(message.canonical)) {
        navigate('/mf/' + message.canonical + window.location.search + window.location.hash, {replace:true});
      }
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [asset,navigate,pathname]);

  useEffect(() => {
    if (!active || !ready || ready !== asset) return;
    const requests = pending.current;
    const unregister = bridge?.register(bindingKey(asset,'main',pathname), request => new Promise(resolve => {
      const requestId = crypto.randomUUID();
      requests.set(requestId, resolve);
      frame.current?.contentWindow?.postMessage({type:'page.invoke',requestId,request},window.location.origin);
    }));
    return () => {
      unregister?.();
      for (const resolve of requests.values()) resolve({ok:false,error:{code:'PAGE_CLOSED',message:'The page was closed.'}});
      requests.clear();
    };
  }, [active,asset,bridge,pathname,ready]);

  if (!document) return null;
  return <section hidden={!active} aria-busy={active && ready !== asset}
    style={{position:'relative',height:'100%',display:active?'flex':'none',flexDirection:'column'}}>
    {loaded !== asset && <div className="absolute inset-x-0 z-10 bg-background">
      <WorkspaceSkeleton label="Opening page" variant="table"/>
    </div>}
    <iframe ref={frame} title="User page" src={'/pages/' + asset + document.search}
      onLoad={() => setLoaded(asset)} style={{border:0,width:'100%',flex:1,minHeight:'75vh'}}/>
  </section>;
}
