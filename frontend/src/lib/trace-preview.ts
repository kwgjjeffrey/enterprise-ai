import {mountLocator} from '../../tracing/page-locator/browser.mjs';
import registry from '../../tracing/registry.json';
import { embeddedTracePreview, localTracePreview, traceCatalogOrigin } from "./trace-preview-session";
let unlockPreview: () => void = () => {};
const previewReady = new Promise<void>(resolve => { unlockPreview = resolve; });
export function authorizeTracePreview() { unlockPreview(); }

export function mountTracePreview() {
  if (!localTracePreview && !embeddedTracePreview) return () => {};
  const mark = () => {
    document.querySelectorAll<HTMLAnchorElement>('a[href]').forEach(anchor => {
      const url = new URL(anchor.href,location.href);
      if (url.origin === location.origin && /^\/(talent|applications|jobs|leads|tasks|settings)(\/|$)/.test(url.pathname)) anchor.setAttribute('data-trace-nav','');
    });
    document.querySelector('[aria-controls="create-options"]')?.setAttribute('data-trace-nav','');
    const labels:Record<string,string>={Resume:'resume','Resume evaluation':'resume_evaluation',Test:'test',Interview:'interview',Offer:'offer',Notes:'notes'};
    document.querySelectorAll<HTMLElement>('[role="tab"]').forEach(tab=>{const value=labels[tab.textContent?.trim()??''];if(value){tab.setAttribute('data-trace-nav','');tab.dataset.traceTab=value;}});
  };
  mark();
  const observer=new MutationObserver(mark);observer.observe(document.getElementById('root')!,{childList:true,subtree:true});
  const dispose=mountLocator({enabled:true,allowedOrigins:[traceCatalogOrigin],getOperations:async()=>{ if(embeddedTracePreview) await previewReady; return registry.operations; }});
  return ()=>{observer.disconnect();dispose();};
}
