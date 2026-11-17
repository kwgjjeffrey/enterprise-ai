import fs from 'node:fs';
import path from 'node:path';
export const USECASE={name:'Portable schema checkbox uses the same API-backed accepted value',description:'Use the semantic starter fixture extended with experiencedOnly:boolean, mapped by its loader to minExperience>=1. Verify unchecked/checked mouse and keyboard states, actual API results, Agent typed assignment, invalid boolean rejection and reload. Remove the owned zero-experience Talent.'};
export const META={id:'ats.pages.mf.semantic-checkbox',module:'pages/mf/semantics/checkbox',surface:'gui',priority:'normal',origin:'acceptance-gap',status:'active',statusReason:'Reviewed Run 20261117T014912Z-08512f4c round 20261117T021925Z-bd3e87fd: actual API, controlled values, keyboard/focus, daemon observations and cleanup verified.',effects:'isolated-write',locks:['read:mf-fixture'],cost:'normal',affectedPaths:['skill/recruitment-superpower/builder/page/templates/talent/src/components/fields.tsx']};
export const REQUIREMENTS={api:{state:'ready'},database:{state:'migrated'},fixtures:{state:'ready'},semantics:{state:'ready'}};
export async function run(ctx){
 const p=ctx.page,publication=JSON.parse(fs.readFileSync(path.join(ctx.parameters.semanticControlsProjectDirectory,'.recruitment/publication.json'),'utf8'));
 const args=['--database-url',ctx.parameters.databaseUrl,'--api-origin',ctx.resources.api.origin,'--fixture-directory',ctx.resources.fixtures.directory];
 const created=await ctx.command('Create zero-experience Talent fixture','python3',['regression_test/support/fixture.py','fixture','mf-checkbox',...args]);ctx.assert('Fixture created',created.code,0);const fixture=JSON.parse(created.stdout);
 try{
  await p.goto(publication.url);const search=p.getByRole('textbox',{name:'Search candidates',exact:true}),checkbox=p.getByRole('checkbox',{name:'Experienced only',exact:true});
  await search.fill(fixture.marker);await p.getByRole('cell',{name:fixture.marker,exact:true}).waitFor();ctx.assert('Default false renders unchecked',await checkbox.isChecked(),false);
  await checkbox.click();await p.getByText('No candidates match this search.',{exact:true}).waitFor();ctx.assert('Checked state filters the real API',await checkbox.isChecked(),true);
  await checkbox.focus();await p.keyboard.press('Space');await p.getByRole('cell',{name:fixture.marker,exact:true}).waitFor();ctx.assert('Space changes the same accepted boolean',await checkbox.isChecked(),false);
  await p.getByText(/Agent connected · Instance/).waitFor();const instance=await p.evaluate(()=>window.__pageRunner.instance);
  const invoke=params=>ctx.command('Assign checkbox through authenticated Agent path','python3',['regression_test/support/mf_cli.py'],{input:JSON.stringify({operation:'action.page',asset_path:publication.assetPath,instance_id:instance,params})});
  const call=await invoke({experiencedOnly:true});ctx.assert('Agent boolean patch succeeds',call.code,0);ctx.assert('Agent reads actual filtered results',JSON.parse(call.stdout).state.items.length,0);ctx.assert('Agent edit updates visible checkbox',await checkbox.isChecked(),true);
  const invalid=await invoke({experiencedOnly:'false'});ctx.assert('String boolean is rejected',invalid.code,1);ctx.assert('Rejected boolean leaves control unchanged',await checkbox.isChecked(),true);
  await p.reload();await p.getByText('No candidates match this search.',{exact:true}).waitFor();ctx.assert('Boolean survives scalar URL reload',await checkbox.isChecked(),true);
 }finally{await ctx.command('Clean zero-experience Talent fixture','python3',['regression_test/support/fixture.py','cleanup',...args],{input:JSON.stringify(fixture)})}
}
