import fs from 'node:fs';
export const USECASE={name:'User-published portable MF Talent page',description:'Use the daemon-published build with real API data. Verify standalone MF loading, shared accept/provide, explicit instance invocation, embedded ATS rendering, filtering, empty state, keyboard and narrow width. Remove the owned recruiting fixture.'};
export const META={
  "id": "ats.pages.mf.gui",
  "module": "pages/mf",
  "surface": "gui",
  "priority": "critical",
  "origin": "requirement",
  "status": "active",
  "effects": "isolated-write",
  "locks": [
    "read:mf-fixture"
  ],
  "cost": "normal",
  "affectedPaths": [
    "server/src/pages",
    "frontend/src/features/pages",
    "skill/recruitment-superpower/local-runtime/src/pages.rs"
  ],
  "statusReason": "Reviewed Run 20261116T144527Z-2397f932 round 20261116T151224Z-181ccc9e: 16 browser assertions, actual standalone and ATS chat/daemon invocation, real API results, injected error state, keyboard/narrow/reload and fixture cleanup."
};
export const REQUIREMENTS={api:{state:'ready'},database:{state:'migrated'},fixtures:{state:'ready'},semantics:{state:'ready'}};
export async function run(ctx){
 const p=ctx.page,publication=JSON.parse(fs.readFileSync('/tmp/ats-mf-local-publication.json','utf8'));
 const args=['--database-url',ctx.parameters.databaseUrl,'--api-origin',ctx.resources.api.origin,'--fixture-directory',ctx.resources.fixtures.directory];
 const created=await ctx.command('Create owned Talent fixture','python3',['regression_test/support/fixture.py','fixture','mf-page',...args]);ctx.assert('Fixture created',created.code,0);const fixture=JSON.parse(created.stdout);
 try{
  await p.setViewportSize({width:1280,height:900});await p.goto(publication.url);await p.getByRole('heading',{name:'Talent Explorer',exact:true}).waitFor();
  ctx.assert('Standalone runner omits ATS shell',await p.getByRole('navigation',{name:'Main navigation'}).count(),0);
  const search=p.getByRole('textbox',{name:'Search candidates',exact:true});await search.fill(fixture.marker);await p.getByRole('cell',{name:fixture.marker,exact:true}).waitFor();
  ctx.assert('Visible filter uses real API data',await p.getByRole('cell',{name:fixture.marker,exact:true}).count(),1);
  await p.getByText(/Agent connected · Instance/).waitFor();const instance=await p.evaluate(()=>window.__pageRunner.instance);
  const invocation=await ctx.command('Invoke standalone page through daemon','python3',['regression_test/support/mf_cli.py'],{input:JSON.stringify({operation:'action.page',asset_path:publication.assetPath,instance_id:instance,params:{q:fixture.marker}})});
  ctx.assert('Daemon invocation succeeds',invocation.code,0);const result=JSON.parse(invocation.stdout);ctx.assert('Agent observes same visible Talent',result.state.items[0].name,fixture.marker);ctx.assert('Agent observes same filter',result.params.q,fixture.marker);
  const verified=await ctx.command('Builder verifies static bytes and the loaded browser build','python3',['regression_test/support/mf_cli.py'],{input:JSON.stringify({operation:'builder.verify',instance_id:instance,params:{q:fixture.marker}})});
  ctx.assert('Builder verification command succeeds',verified.code,0);const acceptance=JSON.parse(verified.stdout);ctx.assert('Builder observes the expected active browser build',acceptance.observation.buildId,publication.buildId);ctx.assert('Builder verifies the real browser workflow',acceptance.status,'verified');
  await search.fill('no-such-talent-mf-7a31');await p.getByText('No candidates match this search.',{exact:true}).waitFor();ctx.assert('Previous disabled on first page',await p.getByRole('button',{name:'Previous',exact:true}).isDisabled(),true);
  await p.getByRole('button',{name:'Clear',exact:true}).click();ctx.assert('Clear updates the visible field',await search.inputValue(),'');
  await p.route('**/api/pages/invoke',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'MF API fixture failure'})}));await search.fill('failure-probe');await p.getByRole('alert').filter({hasText:'MF API fixture failure'}).waitFor();ctx.assert('API failure is visible',await p.getByRole('alert').textContent(),'MF API fixture failure');await p.unroute('**/api/pages/invoke');await p.getByRole('button',{name:'Clear',exact:true}).click();
  await search.focus();await p.keyboard.type(fixture.marker);await p.keyboard.press('Escape');await p.getByRole('cell',{name:fixture.marker,exact:true}).waitFor();
  await ctx.screenshot('Independent MF Talent page');await p.setViewportSize({width:390,height:844});ctx.assert('Narrow layout has no document overflow',await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await ctx.screenshot('Narrow independent page');
  await p.reload();await p.getByRole('cell',{name:fixture.marker,exact:true}).waitFor();ctx.assert('Reload retains query parameters',await search.inputValue(),fixture.marker);
  await p.setViewportSize({width:1360,height:900});await p.goto(publication.workspaceUrl+'#portable-check=keep');const frame=p.frameLocator('iframe[title="User page"]');await frame.getByRole('heading',{name:'Talent Explorer',exact:true}).waitFor();await frame.getByRole('textbox',{name:'Search candidates',exact:true}).fill(fixture.marker);await frame.getByRole('cell',{name:fixture.marker,exact:true}).waitFor();ctx.assert('ATS embeds the same user page',await frame.getByRole('cell',{name:fixture.marker,exact:true}).count(),1);ctx.assert('User page has its own workspace identity',await p.title(),'talent-explorer · ATS Workspace');ctx.assert('Standalone title uses the page contract',await frame.locator('title').textContent(),'Talent Explorer');await ctx.screenshot('Same MF page inside ATS');
  const socketReady=p.waitForEvent('websocket',{predicate:ws=>ws.url().includes('/api/chat')});await p.getByRole('button',{name:'Assistant',exact:true}).click();const ws=await socketReady;
  await ws.waitForEvent('framereceived',{predicate:event=>typeof event.payload==='string'&&event.payload.includes('"type":"ready"')});
  const tab=new URL(ws.url()).searchParams.get('tabId');
  const embedded=await ctx.command('Invoke through the actual ATS chat connection','python3',['regression_test/support/mf_cli.py'],{input:JSON.stringify({operation:'action.page',asset_path:publication.assetPath,params:{q:'mf-page'},_tab_id:tab})});
  ctx.assert('ATS chat connection invokes portable page',embedded.code,0);const observed=JSON.parse(embedded.stdout);ctx.assert('ATS Agent reads the real Talent',observed.state.items[0].name,fixture.marker);ctx.assert('ATS and standalone use the same public section',observed.section,'main');ctx.assert('Agent changed the visible embedded field',await frame.getByRole('textbox',{name:'Search candidates',exact:true}).inputValue(),'mf-page');ctx.assert('Page parameter updates preserve the conversation hash',new URL(p.url()).hash,'#portable-check=keep');
 }finally{await ctx.command('Clean owned Talent fixture','python3',['regression_test/support/fixture.py','cleanup',...args],{input:JSON.stringify(fixture)})}
}
