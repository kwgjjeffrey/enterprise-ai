import fs from 'node:fs';
import path from 'node:path';
export const USECASE={name:'Builder visualization owns real SQL loading and shared page observations',description:'Load a report built by the standard page Builder against the isolated real SQL API. Filter an owned application by its department; operate preset/status selects with keyboard and Escape/focus; compare actual chart data with Agent observations; reject invalid patches; verify empty/error/retry, reload, narrow layout and ATS embedding. Clean the owned recruiting fixture.'};
export const META={
  "id": "ats.pages.mf.visualization",
  "module": "pages/mf/visualization",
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
    "skill/recruitment-superpower/builder/page"
  ],
  "statusReason": "Reviewed real API and owned fixture cleanup in Run 20261117T051030Z-ffa92c15 round 20261117T051520Z-6ac2d79c: 17 functional assertions, actual keyboard/focus, SQL/Agent observations, errors, 390px, reload and ATS screenshots."
};
export const REQUIREMENTS={api:{state:'ready'},database:{state:'migrated'},fixtures:{state:'ready'},semantics:{state:'ready'}};
export async function run(ctx){
 const p=ctx.page,project=ctx.parameters.visualizationProjectDirectory,publication=JSON.parse(fs.readFileSync(path.join(project,'.recruitment/publication.json'),'utf8'));
 const args=['--database-url',ctx.parameters.databaseUrl,'--api-origin',ctx.resources.api.origin,'--fixture-directory',ctx.resources.fixtures.directory];
 const created=await ctx.command('Create owned SQL chart fixture','python3',['regression_test/support/fixture.py','fixture','mf-viz',...args]);ctx.assert('Fixture created',created.code,0);const fixture=JSON.parse(created.stdout);
 let instance;
 const invoke=params=>ctx.command('Invoke the same SQL-backed report through the daemon','python3',['regression_test/support/mf_cli.py'],{input:JSON.stringify({operation:'action.page',asset_path:publication.assetPath,instance_id:instance,params})});
 try{
  await p.setViewportSize({width:1360,height:960});await p.goto(publication.url);
  const department=p.getByRole('textbox',{name:'Department',exact:true}),period=p.getByRole('combobox',{name:'Created within',exact:true}),status=p.getByRole('combobox',{name:'Application status',exact:true});
  await department.fill(fixture.marker);await p.getByTestId('viz-total').filter({hasText:'1'}).waitFor();await p.getByRole('cell',{name:fixture.marker,exact:true}).first().waitFor();
  ctx.assert('Owned application counted from actual SQL',await p.getByTestId('viz-total').textContent(),'Applications1');
  ctx.assert('Three actual ECharts canvases',await p.locator('canvas').count(),3);
  await period.click();await p.getByRole('option',{name:'Last 30 days',exact:true}).click();await p.getByRole('cell',{name:fixture.marker,exact:true}).first().waitFor();
  await period.press('ArrowDown');await p.getByRole('option',{name:'Year to date',exact:true}).waitFor();await p.keyboard.press('Escape');await p.getByRole('option',{name:'Year to date',exact:true}).waitFor({state:'hidden'});await p.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Created within');ctx.assert('Escape returns focus',await period.evaluate(el=>document.activeElement===el),true);
  await status.click();await p.getByRole('option',{name:'Archived',exact:true}).waitFor();await p.waitForFunction(()=>document.activeElement?.getAttribute('role')==='option');await p.keyboard.press('End');await p.waitForFunction(()=>document.activeElement?.textContent==='Archived');await p.keyboard.press('Enter');await status.filter({hasText:'Archived'}).waitFor();await p.getByTestId('viz-total').filter({hasText:'0'}).waitFor();
  ctx.assert('No matching rows produce the actual empty charts',await p.getByText('No data for these filters',{exact:true}).count(),4);
  await p.getByText(/Agent connected · Instance/).waitFor();instance=await p.evaluate(()=>window.__pageRunner.instance);
  const empty=await invoke({});ctx.assert('Agent reads the same empty SQL result',JSON.parse(empty.stdout).state.total,0);
  const loaded=await invoke({status:''});ctx.assert('Agent restores actual application data',JSON.parse(loaded.stdout).state.total,1);ctx.assert('Agent changes the human select',await status.textContent(),'All applications');
  const invalid=await invoke({department:'x'.repeat(121)});ctx.assert('Invalid Agent patch rejected',invalid.code,1);ctx.assert('Rejected patch preserves the visible department',await department.inputValue(),fixture.marker);
  const failure=await invoke({department:'\u0000'});ctx.assert('Real SQL failure is a failed page operation',failure.code,1);await p.getByRole('alert').waitFor();ctx.assert('Error removes stale charts',await p.locator('canvas').count(),0);
  const recovered=await invoke({department:fixture.marker});ctx.assert('Changing the invalid filter recovers',JSON.parse(recovered.stdout).state.total,1);
  await p.route('**/api/sql/query',route=>route.abort());await p.getByRole('button',{name:'Refresh',exact:true}).click();await p.getByRole('alert').waitFor();await p.unroute('**/api/sql/query');await p.getByRole('button',{name:'Retry',exact:true}).click();await p.getByRole('cell',{name:fixture.marker,exact:true}).first().waitFor();
  await p.setViewportSize({width:390,height:844});await status.click();await p.getByRole('option',{name:'Archived',exact:true}).waitFor();await p.keyboard.press('Escape');ctx.assert('Narrow report has no document overflow',await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await ctx.screenshot('SQL report at narrow width');
  await p.reload();await p.getByRole('cell',{name:fixture.marker,exact:true}).first().waitFor();ctx.assert('Reload restores real shared filters',await department.inputValue(),fixture.marker);ctx.assert('Preset survives reload',await period.textContent(),'Last 30 days');
  await p.setViewportSize({width:1360,height:960});await p.goto(publication.workspaceUrl);const frame=p.frameLocator('iframe[title="User page"]');await frame.getByRole('textbox',{name:'Department',exact:true}).fill(fixture.marker);await frame.getByRole('cell',{name:fixture.marker,exact:true}).first().waitFor();ctx.assert('ATS embeds the same Viz module and API workflow',await frame.locator('canvas').count(),3);await ctx.screenshot('Builder SQL report in ATS');
 }finally{await ctx.command('Clean owned visualization fixture','python3',['regression_test/support/fixture.py','cleanup',...args],{input:JSON.stringify(fixture)})}
}
