function bindings(ctx){return ['--database-url',ctx.parameters.databaseUrl,'--api-origin',ctx.resources.api.origin,'--fixture-directory',ctx.resources.fixtures.directory];}
export async function apiScenario(ctx,name){
 const result=await ctx.command('Exercise '+name+' against the real API','python3',['regression_test/support/fixture.py','scenario',name,...bindings(ctx)]);
 const output=JSON.parse(result.stdout);
 for(const c of output.checks||[])ctx.assert(c.name,c.actual,c.expected);
 ctx.assert(output.error||'Scenario completed and fixtures cleaned',result.code,0);
}
async function command(ctx,operation,name,data){
 const result=await ctx.command(operation+' '+(name||'owned fixtures'),'python3',['regression_test/support/fixture.py',operation,...(name?[name]:[]),...bindings(ctx)],data?{input:JSON.stringify(data)}:{});
 ctx.assert(operation+' command succeeded',result.code,0);return JSON.parse(result.stdout);
}
async function save(ctx,fixture,method='POST',button='Save'){
 const [response]=await Promise.all([ctx.page.waitForResponse(r=>new URL(r.url()).pathname.startsWith('/api/applications/'+fixture.applicationId+'/activities')&&r.request().method()===method),ctx.page.getByRole('button',{name:button,exact:true}).click()]);
 ctx.assert('Form committed successfully',response.status(),method==='POST'?201:200);return response.json();
}
async function reload(ctx,fixture){
 const response=ctx.page.waitForResponse(r=>new URL(r.url()).pathname==='/api/applications/'+fixture.applicationId+'/activities'&&r.request().method()==='GET');
 await ctx.page.reload({waitUntil:'domcontentloaded'});ctx.assert('Reload reads the persisted aggregate',(await response).status(),200);
}
async function verify(ctx,fixture,table,id,expected){
 const result=await command(ctx,'verify',table,fixture);const record=result.rows.find(r=>r.id===id);
 ctx.assert('Committed record belongs to its domain table',Boolean(record),true);
 for(const [key,value] of Object.entries(expected))ctx.assert(table+' persisted '+key,record[key],value);
 return record;
}
export async function guiScenario(ctx,name){
 const fixture=await command(ctx,'fixture','gui-'+name);const p=ctx.page;
 const tabs={'resume-evaluation':'resume_evaluation',assessment:'test','interview-arrangement':'interview','interview-feedback':'interview',offer:'offer'};
 try{
  await p.setViewportSize({width:1360,height:900});
  let scheduled;
  if(name==='interview-feedback')scheduled=await command(ctx,'seed','interview',fixture);
  await p.goto(ctx.resources.api.origin+'/recruitment/applications/'+fixture.applicationId+'/talent/'+fixture.talentId+'?tab='+tabs[name],{waitUntil:'domcontentloaded'});
  await p.getByRole('heading',{name:fixture.marker,exact:true}).waitFor();
  if(name==='resume-evaluation'){
   await p.getByRole('button',{name:'Add evaluation',exact:true}).click();
   await p.getByRole('radio',{name:'Yes',exact:true}).check();await p.getByRole('checkbox',{name:'Relevant experience',exact:true}).check();await p.getByRole('textbox',{name:'Notes',exact:true}).fill('GUI evaluation persisted');
   const record=await save(ctx,fixture);ctx.assert('Legacy evaluation kind preserved',record.kind,'resume_evaluation');
   await reload(ctx,fixture);await p.getByText('GUI evaluation persisted',{exact:false}).waitFor();
   await p.getByRole('button',{name:'Edit Resume evaluation',exact:true}).click();await p.getByRole('radio',{name:'No',exact:true}).check();await p.getByRole('textbox',{name:'Notes',exact:true}).fill('GUI evaluation revised');await save(ctx,fixture,'PUT');
   await reload(ctx,fixture);await p.getByText('GUI evaluation revised',{exact:false}).waitFor();await verify(ctx,fixture,'resume-evaluations',record.id,{outcome:'no',reviewerId:fixture.ownerId,reasons:['Relevant experience'],notes:'GUI evaluation revised'});
  }else if(name==='assessment'){
   await p.getByRole('button',{name:'Add test result',exact:true}).click();await p.getByRole('radio',{name:'Passed',exact:true}).check();await p.getByRole('spinbutton',{name:'Score (optional)',exact:true}).fill('87');const record=await save(ctx,fixture);
   await reload(ctx,fixture);await p.getByText('Score 87/100',{exact:false}).waitFor();
   await p.getByRole('button',{name:'Edit Test',exact:true}).click();await p.getByRole('radio',{name:'Failed',exact:true}).check();await p.getByRole('spinbutton',{name:'Score (optional)',exact:true}).fill('');await save(ctx,fixture,'PUT');await reload(ctx,fixture);await verify(ctx,fixture,'assessments',record.id,{status:'failed',score:null});
  }else if(name==='offer'){
   await p.getByRole('button',{name:'Add offer',exact:true}).click();await p.getByRole('radio',{name:'Extended',exact:true}).check();await p.getByRole('textbox',{name:'Offer terms',exact:true}).fill('GUI offer terms: salary and equity');const record=await save(ctx,fixture);
   await reload(ctx,fixture);await p.getByText('GUI offer terms: salary and equity',{exact:false}).waitFor();
   await p.getByRole('button',{name:'Edit Offer',exact:true}).click();await p.getByRole('radio',{name:'Accepted',exact:true}).check();await p.getByRole('textbox',{name:'Offer terms',exact:true}).fill('GUI offer terms revised');await save(ctx,fixture,'PUT');await reload(ctx,fixture);await p.getByText('GUI offer terms revised',{exact:false}).waitFor();await verify(ctx,fixture,'offers',record.id,{status:'accepted',terms:'GUI offer terms revised'});
  }else if(name==='interview-arrangement'){
   await p.getByRole('button',{name:'Schedule interview',exact:true}).click();await p.getByRole('tab',{name:'Remote',exact:true}).click();
   const interviewer=p.getByRole('combobox',{name:'Interviewer',exact:true});await interviewer.click();await p.getByRole('option',{name:/Regression Interviewer/}).click();
   await p.getByRole('button',{name:'Date',exact:true}).click();await ctx.screenshot('Expanded date picker');await p.getByRole('button',{name:'Today',exact:true}).click();
   for(const [label,value] of [['Start time hour (24-hour)','10'],['Start time minute','15'],['End time hour (24-hour)','11'],['End time minute','45']]){await p.getByRole('combobox',{name:label,exact:true}).click();await p.getByRole('option',{name:value,exact:true}).click();}
   await p.getByRole('checkbox',{name:'Save to job',exact:true}).check();const record=await save(ctx,fixture);ctx.assert('Schedule keeps the legacy kind',record.kind,'interview_arrangement');
   await reload(ctx,fixture);await p.getByRole('button',{name:'Join video interview',exact:true}).waitFor();await verify(ctx,fixture,'interview-arrangements',record.id,{interviewerId:fixture.interviewerId,mode:'remote',scheduledAt:record.scheduledAt,endsAt:record.endsAt,timeZone:record.timeZone});
   await p.getByRole('button',{name:'Interview minutes',exact:true}).click();await p.getByRole('textbox',{name:'Interview minutes',exact:true}).fill('GUI meeting minutes');await save(ctx,fixture,'PUT','Save minutes');await reload(ctx,fixture);await verify(ctx,fixture,'interview-arrangements',record.id,{minutes:'GUI meeting minutes'});
  }else{
   await p.locator('.activity-list').getByRole('button',{name:'Record feedback',exact:true}).click();await p.getByRole('radio',{name:'Strong yes',exact:true}).check();await p.getByRole('textbox',{name:'Feedback',exact:true}).fill('GUI interview feedback persisted');const record=await save(ctx,fixture);ctx.assert('Feedback links to the scheduled interview',record.arrangementId,scheduled.id);
   await reload(ctx,fixture);await p.getByText('GUI interview feedback persisted',{exact:true}).waitFor();await verify(ctx,fixture,'interview-feedback',record.id,{arrangementId:scheduled.id,outcome:'strong_yes'});await verify(ctx,fixture,'interview-arrangements',scheduled.id,{status:'completed'});
   await p.getByRole('button',{name:'Edit feedback',exact:true}).click();await p.getByRole('radio',{name:'Mixed',exact:true}).check();await p.getByRole('textbox',{name:'Feedback',exact:true}).fill('GUI feedback revised');await save(ctx,fixture,'PUT');await reload(ctx,fixture);await p.getByText('GUI feedback revised',{exact:true}).waitFor();await verify(ctx,fixture,'interview-feedback',record.id,{outcome:'mixed',notes:'GUI feedback revised'});
  }
  await ctx.screenshot(name+' desktop persisted result');await p.setViewportSize({width:390,height:844});await reload(ctx,fixture);await p.getByRole('heading',{name:fixture.marker,exact:true}).waitFor();await ctx.screenshot(name+' narrow persisted result');ctx.assert('Application remains the intended fixture',new URL(p.url()).pathname.includes(fixture.applicationId),true);
 }finally{await command(ctx,'cleanup',undefined,fixture);}
}
