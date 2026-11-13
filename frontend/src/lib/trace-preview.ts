import {mountLocator} from '../../tracing/page-locator/browser.mjs';
import registry from '../../tracing/registry.json';
// Local developer preview only. Normal production sessions never mount a locator.
export function mountTracePreview() {
  if (!['127.0.0.1','localhost'].includes(location.hostname) || !new URLSearchParams(location.search).has('ats-diagnostics')) return () => {};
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
  const dispose=mountLocator({enabled:true,allowedOrigins:['http://127.0.0.1:53482'],getOperations:()=>registry.operations});
  return ()=>{observer.disconnect();dispose();};
}
