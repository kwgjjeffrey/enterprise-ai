import fs from 'node:fs';
import path from 'node:path';
export const USECASE={name:'Schema-driven MF controls and real shared observations',description:'Operate a page created by the semantic starter against the real API. Exercise Radix selection by mouse/keyboard, Escape/focus, invalid atomic Agent patches, empty results, failure/retry with stale rows removed, narrow layout and reload. Both standalone and ATS consume the same compiled build. Clean the owned Talent fixture.'};
export const META={id:'ats.pages.mf.semantics',module:'pages/mf/semantics',surface:'gui',priority:'critical',origin:'requirement',status:'active',statusReason:'Reviewed Run 20261117T014912Z-08512f4c round 20261117T021925Z-bd3e87fd: actual API, controlled values, keyboard/focus, daemon observations and cleanup verified.',effects:'isolated-write',locks:['read:mf-fixture'],cost:'normal',affectedPaths:['skill/recruitment-superpower/builder/page','page-runtime/contracts/portable.ts']};
export const REQUIREMENTS={api:{state:'ready'},database:{state:'migrated'},fixtures:{state:'ready'},semantics:{state:'ready'}};
export async function run(ctx){
 const p=ctx.page,project=ctx.parameters.semanticProjectDirectory,publication=JSON.parse(fs.readFileSync(path.join(project,'.recruitment/publication.json'),'utf8'));
 const args=['--database-url',ctx.parameters.databaseUrl,'--api-origin',ctx.resources.api.origin,'--fixture-directory',ctx.resources.fixtures.directory];
 const created=await ctx.command('Create owned semantic page fixture','python3',['regression_test/support/fixture.py','fixture','mf-semantics',...args]);ctx.assert('Fixture created',created.code,0);const fixture=JSON.parse(created.stdout);
 const invoke=(params)=>ctx.command('Operate the same page through authenticated daemon','python3',['regression_test/support/mf_cli.py'],{input:JSON.stringify({operation:'action.page',asset_path:publication.assetPath,instance_id:instance,params})});
 let instance;
 try{
  await p.setViewportSize({width:1280,height:900});await p.goto(publication.url);
  const search=p.getByRole('textbox',{name:'Search candidates',exact:true}),choice=p.getByRole('combobox',{name:'Availability',exact:true});
  await search.fill(fixture.marker);await p.getByRole('cell',{name:fixture.marker,exact:true}).waitFor();
  await choice.click();await p.getByRole('option',{name:'Open to opportunities',exact:true}).click();await p.getByRole('cell',{name:fixture.marker,exact:true}).waitFor();
  ctx.assert('Selected label is visible',await choice.textContent(),'Open to opportunities');
  await choice.focus();await p.keyboard.press('Space');await p.getByRole('option',{name:'Unavailable',exact:true}).waitFor();await p.keyboard.press('Escape');
  await p.getByRole('option',{name:'Unavailable',exact:true}).waitFor({state:'hidden'});
  await p.waitForFunction(()=>document.activeElement?.getAttribute('role')==='combobox');
  ctx.assert('Escape returns focus to selection trigger',await choice.evaluate(el=>document.activeElement===el),true);
  await choice.press('ArrowDown');await p.getByRole('option',{name:'Unavailable',exact:true}).waitFor();await p.waitForFunction(()=>document.activeElement?.getAttribute('role')==='option');await p.keyboard.press('End');await p.waitForFunction(()=>document.activeElement?.textContent==='Unavailable');await p.keyboard.press('Enter');await p.getByRole('option',{name:'Unavailable',exact:true}).waitFor({state:'hidden'});await choice.filter({hasText:'Unavailable'}).waitFor();
  ctx.assert('Keyboard selection uses the existing select',await choice.textContent(),'Unavailable');
  await p.getByText('No candidates match this search.',{exact:true}).waitFor();
  await p.getByText(/Agent connected · Instance/).waitFor();instance=await p.evaluate(()=>window.__pageRunner.instance);
  const changed=await invoke({q:fixture.marker,availability:'open',minExperience:0});ctx.assert('Agent invocation succeeds',changed.code,0);
  const result=JSON.parse(changed.stdout);ctx.assert('Agent sees the actual loaded row',result.state.items[0].name,fixture.marker);ctx.assert('Agent sees typed filter values',result.params.minExperience,0);ctx.assert('Agent selection updates visible human control',await choice.textContent(),'Open to opportunities');
  const invalid=await invoke({q:'must-not-apply',minExperience:61});ctx.assert('Invalid Agent patch fails',invalid.code,1);ctx.assert('Rejected patch changes no visible fields',await search.inputValue(),fixture.marker);
  await p.route('**/api/pages/invoke',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'Semantic API fixture failure'})}));
  await search.fill(fixture.marker+'-error');await p.getByRole('alert').filter({hasText:'Semantic API fixture failure'}).waitFor();
  ctx.assert('Failed request removes previous business rows',await p.getByRole('cell',{name:fixture.marker,exact:true}).count(),0);
  await p.unroute('**/api/pages/invoke');await p.getByRole('button',{name:'Retry',exact:true}).click();await p.getByText('No candidates match this search.',{exact:true}).waitFor();
  await search.fill(fixture.marker);await p.getByRole('cell',{name:fixture.marker,exact:true}).waitFor();
  ctx.assert('Previous disabled on first page',await p.getByRole('button',{name:'Previous',exact:true}).isDisabled(),true);
  await p.getByRole('spinbutton',{name:'Minimum experience (years)',exact:true}).fill('61');await p.getByRole('alert').filter({hasText:'Invalid page parameter'}).waitFor();
  ctx.assert('Invalid human value keeps the accepted numeric state',await p.getByRole('spinbutton',{name:'Minimum experience (years)',exact:true}).inputValue(),'0');
  await p.setViewportSize({width:390,height:844});await choice.click();await p.getByRole('option',{name:'Open to opportunities',exact:true}).waitFor();await p.keyboard.press('Escape');
  ctx.assert('Narrow page has no document overflow',await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await ctx.screenshot('Schema-driven portable page at narrow width');
  await p.reload();await p.getByRole('cell',{name:fixture.marker,exact:true}).waitFor();ctx.assert('Reload restores the schema-backed choice',await choice.textContent(),'Open to opportunities');
  const verified=await ctx.command('Verify all static bytes and actual browser build','python3',['regression_test/support/mf_cli.py'],{input:JSON.stringify({operation:'builder.verify',project_directory:project,instance_id:await p.evaluate(()=>window.__pageRunner.instance),params:{q:fixture.marker}})});
  ctx.assert('Build verification succeeds',verified.code,0);ctx.assert('Verified expected loaded build',JSON.parse(verified.stdout).observation.buildId,publication.buildId);
  await p.setViewportSize({width:1360,height:900});await p.goto(publication.workspaceUrl);const frame=p.frameLocator('iframe[title="User page"]');await frame.getByRole('textbox',{name:'Search candidates',exact:true}).fill(fixture.marker);await frame.getByRole('cell',{name:fixture.marker,exact:true}).waitFor();
  ctx.assert('ATS embeds the same compiled schema-driven controls',await frame.getByRole('combobox',{name:'Availability',exact:true}).count(),1);await ctx.screenshot('Semantic MF page embedded in ATS');
 }finally{await ctx.command('Clean owned semantic page fixture','python3',['regression_test/support/fixture.py','cleanup',...args],{input:JSON.stringify(fixture)})}
}
