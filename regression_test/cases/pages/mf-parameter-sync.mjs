import fs from 'node:fs';
export const USECASE={name:'Embedded page parameter updates preserve route and runner',description:'Use the real published funnel and SQL API. Exercise sort, filtering and clearing inside ATS, verify host query/hash synchronization with no document navigation or runner replacement, then reload the accepted query. No recruiting data is written.'};
export const META={id:'ats.pages.mf.parameter-sync',module:'pages/mf',surface:'gui',priority:'critical',origin:'bug',status:'active',statusReason:'Reviewed Run 20261119T053338Z-2484b01c: exact former broken URL retained, repair round 20261119T053515Z-05c84a09 passed 24 real-API checks; production Chrome sort/filter/reset/reload passed with stable asset identity and no business writes.',effects:'read-only',locks:[],cost:'normal',affectedPaths:['frontend/src/features/pages/PortablePage.tsx','page-runtime/runner']};
export const REQUIREMENTS={api:{state:'ready'},database:{state:'migrated'},fixtures:{state:'ready'},semantics:{state:'ready'}};
export async function run(ctx){
 const p=ctx.page,publication=JSON.parse(fs.readFileSync(ctx.parameters.funnelPublicationFile,'utf8'));
 const workspace=new URL(publication.workspaceUrl);workspace.hash='parameter-sync=keep';
 await p.setViewportSize({width:1440,height:1000});await p.goto(workspace.href);
 const frame=p.frameLocator('iframe[title="User page"]'),ready=()=>frame.locator('[aria-label="Metric report"][aria-busy="false"]').waitFor();
 await frame.getByRole('heading',{name:'Application funnel',exact:true}).waitFor();await ready();
 const before=new URL(p.url()),instance=await frame.locator('body').evaluate(()=>window.__pageRunner.instance);
 let documents=0,opens=0;const track=r=>{if(r.resourceType()==='document')documents++;if(r.url().includes('/api/pages/open?'))opens++;};p.on('request',track);
 const header=frame.locator('.metric-grid .ag-header-cell[col-id="new_application"]');
 const sort=async(expected)=>{
  await header.click();
  await p.waitForFunction(()=>location.search.includes('sortMetric=')||location.pathname.includes('sortMetric='));
  ctx.assert('Sort parameters never become an asset path',new URL(p.url()).pathname,before.pathname);
  await p.waitForURL(url=>url.searchParams.get('sortMetric')==='new_application'&&(url.searchParams.get('sortDirection')??'desc')===expected);
  await ready();ctx.assert('Sort '+expected+' preserves the page route',new URL(p.url()).pathname,before.pathname);
  ctx.assert('Sort '+expected+' retains the runner instance',await frame.locator('body').evaluate(()=>window.__pageRunner.instance),instance);
  ctx.assert('Header advertises '+expected,await header.getAttribute('aria-sort'),expected==='desc'?'descending':'ascending');
 };
 try{
  await sort('desc');await sort('asc');
  await frame.getByRole('button',{name:'Period',exact:true}).click();await frame.getByRole('dialog',{name:'Date range',exact:true}).getByRole('button',{name:'Last month',exact:true}).click();await p.waitForURL(url=>url.searchParams.get('period')==='last_month');await ready();
  ctx.assert('Filter updates the query without changing the asset',new URL(p.url()).pathname,before.pathname);
  ctx.assert('Filter retains the same runner',await frame.locator('body').evaluate(()=>window.__pageRunner.instance),instance);
  await frame.getByRole('button',{name:'Reset filters',exact:true}).click();await p.waitForURL(url=>!url.search);await ready();
  ctx.assert('Clearing the last query retains the page identity',new URL(p.url()).pathname,before.pathname);ctx.assert('Conversation hash survives parameter updates',new URL(p.url()).hash,before.hash);
  await sort('desc');ctx.assert('Sorting and filtering make no document request',documents,0);ctx.assert('Sorting and filtering never reopen the published asset',opens,0);
  ctx.assert('Iframe URL is stable while its history query changes',await p.locator('iframe[title="User page"]').getAttribute('src'),'/pages/'+before.pathname.slice(4));
  await ctx.screenshot('Embedded sort keeps its published page and query');
 }finally{p.off('request',track);}
 await p.reload();await ready();await header.waitFor();
 ctx.assert('Reload keeps the same asset route',new URL(p.url()).pathname,before.pathname);ctx.assert('Reload restores the sorted query',new URL(p.url()).searchParams.get('sortMetric'),'new_application');ctx.assert('Reload restores the sorted header',await header.getAttribute('aria-sort'),'descending');ctx.assert('Reload intentionally creates a new runner',await frame.locator('body').evaluate(()=>window.__pageRunner.instance)!==instance,true);
 await p.setViewportSize({width:390,height:844});await header.click();await p.waitForURL(url=>url.searchParams.get('sortDirection')==='asc');await ready();ctx.assert('Narrow embedded sort still preserves the route',new URL(p.url()).pathname,before.pathname);await ctx.screenshot('Narrow embedded sort retains its page');
}
