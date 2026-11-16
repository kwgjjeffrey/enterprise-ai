export const USECASE={name:'Archive reasons inside the tag input',description:'Archive owned application with presets and custom inline chips; verify empty validation, Enter, deduplication/removal, disabled save, Escape/focus, desktop/narrow and persistence, then cleanup.'};
export const META={
  "id": "ats.recruiting.archive-tags.gui",
  "module": "recruiting/application/archive-tags",
  "surface": "gui",
  "priority": "critical",
  "origin": "bug",
  "status": "active",
  "effects": "isolated-write",
  "locks": [],
  "cost": "fast",
  "affectedPaths": [
    "frontend/src/components/omni/field-controls.tsx",
    "frontend/src/components/schema-fields.tsx",
    "frontend/src/features/application/record.schema.ts"
  ],
  "statusReason": "Reviewed Run 20261116T113919Z-612a189f round 20261116T114132Z-e6152a32: 21 real API/browser assertions and cleanup; production archive/reload/restore verified."
};
export const REQUIREMENTS={api:{state:'ready'},database:{state:'migrated'},fixtures:{state:'ready'}};
export async function run(ctx){
 const p=ctx.page,origin=ctx.resources.api.origin,args=['--database-url',ctx.parameters.databaseUrl,'--api-origin',origin,'--fixture-directory',ctx.resources.fixtures.directory];
 async function command(op,data){const r=await ctx.command(op,'python3',['regression_test/support/fixture.py',op,...(op==='fixture'?['archive-tags']:[]),...args],data?{input:JSON.stringify(data)}:{});ctx.assert(op+' succeeded',r.code,0);return JSON.parse(r.stdout);}
 let release;const f=await command('fixture'),path='/api/applications/'+f.applicationId;
 async function state(){const r=await p.request.get(origin+path);ctx.assert('Application read succeeds',r.ok(),true);return r.json();}
 async function submit(){const [r]=await Promise.all([p.waitForResponse(r=>new URL(r.url()).pathname===path+'/status'&&r.request().method()==='PATCH'),p.getByRole('button',{name:'Archive application',exact:true}).click()]);ctx.assert('Archive write succeeds',r.status(),200);await p.getByRole('button',{name:'Restore',exact:true}).waitFor();}
 try{
 await p.setViewportSize({width:1360,height:900});await p.goto(origin+'/applications/'+f.applicationId+'/talent/'+f.talentId);const archive=p.getByRole('button',{name:'Archive',exact:true});await archive.click();const dialog=p.getByRole('dialog',{name:'Archive application',exact:true}),input=dialog.getByRole('textbox',{name:'Custom archive reasons',exact:true}),shell=dialog.locator('[data-tags-input="inline"]');await input.waitFor();
 ctx.assert('Duplicate Archive reasons label removed',await dialog.locator('label').filter({hasText:/^Archive reasons$/}).count(),0);ctx.assert('Add button removed',await dialog.getByRole('button',{name:/^Add /}).count(),0);
 await p.getByRole('button',{name:'Archive application',exact:true}).click();await dialog.getByText('Archived applications need a reason; active applications have no archive reasons.',{exact:true}).waitFor();
 await dialog.getByRole('checkbox',{name:'Not a fit',exact:true}).press('Space');await input.fill('  Later start  ');await input.press('Enter');ctx.assert('Enter adds without submitting',(await state()).status,'active');ctx.assert('Selected preset and custom chip share input shell',await shell.getByRole('button',{name:/^Remove /}).count(),2);
 await input.fill('Later start');await input.press('Enter');ctx.assert('Duplicate custom tags ignored',await shell.getByRole('button',{name:'Remove Later start',exact:true}).count(),1);await shell.getByRole('button',{name:'Remove Not a fit',exact:true}).click();ctx.assert('Chip removal unchecks preset',await dialog.getByRole('checkbox',{name:'Not a fit',exact:true}).isChecked(),false);ctx.assert('Removal returns input focus',await input.evaluate(el=>el===document.activeElement),true);await dialog.getByRole('checkbox',{name:'Offer declined',exact:true}).check();await ctx.screenshot('Archive tags and input share one border');
 await p.keyboard.press('Escape');await archive.and(p.locator(':focus')).waitFor();ctx.assert('Escape returns focus to Archive',await archive.evaluate(el=>el===document.activeElement),true);await archive.click();await input.waitFor();while(await shell.getByRole('button',{name:/^Remove /}).count())await shell.getByRole('button',{name:/^Remove /}).first().click();await dialog.getByRole('checkbox',{name:'Not a fit',exact:true}).check();await input.fill('Saved custom reason');await input.press('Enter');
 const gate=new Promise(resolve=>release=resolve);await p.route('**'+path+'/status',async route=>{await gate;await route.continue();});const response=p.waitForResponse(r=>new URL(r.url()).pathname===path+'/status');await p.getByRole('button',{name:'Archive application',exact:true}).click();await p.getByRole('button',{name:'Archiving…',exact:true}).waitFor();ctx.assert('Inline input disabled during save',await input.isDisabled(),true);release();ctx.assert('Pending save succeeds',(await response).status(),200);await p.unroute('**'+path+'/status');await p.getByRole('button',{name:'Restore',exact:true}).waitFor();await p.reload();await p.getByRole('button',{name:'Restore',exact:true}).waitFor();ctx.assert('Preset/custom canonical values persist',(await state()).archiveReasons,['Not a fit','Saved custom reason']);
 await p.getByRole('button',{name:'Restore',exact:true}).click();await archive.waitFor();await p.setViewportSize({width:390,height:844});await archive.click();await dialog.getByRole('checkbox',{name:'Candidate withdrew',exact:true}).check();await input.fill('Narrow custom reason with a long label');await input.press('Enter');await ctx.screenshot('Inline archive tags at 390px');ctx.assert('Narrow dialog has no horizontal overflow',await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);const bounds=await shell.boundingBox(),tag=await shell.getByRole('button',{name:'Remove Narrow custom reason with a long label',exact:true}).boundingBox(),entry=await input.boundingBox();ctx.assert('Chips and input remain within shared border',tag.x>=bounds.x&&tag.x+tag.width<=bounds.x+bounds.width&&entry.x>=bounds.x&&entry.x+entry.width<=bounds.x+bounds.width,true);await submit();await p.reload();await p.getByRole('button',{name:'Restore',exact:true}).waitFor();ctx.assert('Narrow save persists',(await state()).archiveReasons,['Candidate withdrew','Narrow custom reason with a long label']);
 await p.goto(origin+'/applications/'+f.applicationId+'/talent/'+f.talentId+'?tab=resume_evaluation');await p.getByRole('button',{name:'Add evaluation',exact:true}).click();await p.getByRole('textbox',{name:'Custom reasons',exact:true}).waitFor();ctx.assert('Other multi-choice consumers retain their existing presentation',await p.locator('[data-tags-input=stacked]').count(),1);await p.getByRole('textbox',{name:'Custom reasons',exact:true}).fill('Legacy field check');await p.getByRole('textbox',{name:'Custom reasons',exact:true}).press('Enter');await p.getByRole('button',{name:'Remove Legacy field check',exact:true}).waitFor();
 }finally{release?.();await p.unroute('**'+path+'/status');await command('cleanup',f);}
}
