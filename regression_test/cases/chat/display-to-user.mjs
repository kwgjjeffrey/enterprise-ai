export const USECASE = {
 name: 'Display page invocations and SQL results from recorded tool XML',
 description: 'Use a real Codex App Server session, installed Skill, authenticated API and Semantics. Read page state without parameters and with empty parameters before applying filters; only the filtered page produces a card. Execute read-only SQL with XML-sensitive text, duplicate labels and an exact integer. Verify inline and expanded tables, empty and malformed results, keyboard/Escape/focus, narrow layout, direct page restoration without a daemon round trip, and the same cards after history reload. No recruiting writes.',
};
export const META = {
  "id": "ats.chat.display-to-user",
  "module": "chat/display-to-user",
  "surface": "gui",
  "priority": "critical",
  "origin": "requirement",
  "status": "active",
  "effects": "isolated-write",
  "locks": [
    "write:chat-fixture"
  ],
  "cost": "slow",
  "affectedPaths": [
    "frontend/src/features/chat",
    "frontend/src/lib/pages/use-binding.ts",
    "frontend/src/components/sql-result-grid.tsx",
    "skill/recruitment-superpower/utils",
    "skill/recruitment-superpower/local-runtime/src/broker.rs",
    "skill/recruitment-superpower/local-runtime/src/items.rs"
  ],
  "statusReason": "Reviewed Run 20261119T093934Z-b0e42afb: 25 assertions verified native no-parameter/empty-parameter reads without XML, one applied page card, SQL/history/replay, unsaved form observation, and closed-page rejection without navigation or writes."
};
export const REQUIREMENTS = {api:{state:'ready'},fixtures:{state:'ready'},semantics:{state:'ready'}};
export async function run(ctx) {
 const p=ctx.page,frames=[],received=[];let tabId='',businessWrites=0;
 p.on('request',request=>{if(request.method()==='POST'&&new URL(request.url()).pathname==='/api/talent')businessWrites++;});
 p.on('websocket',ws=>{if(ws.url().includes('/api/chat')){
  tabId=new URL(ws.url()).searchParams.get('tabId');
  ws.on('framesent',e=>{try{frames.push(JSON.parse(String(e.payload)));}catch{}});
  ws.on('framereceived',e=>{try{received.push(JSON.parse(String(e.payload)));}catch{}});
 }});
 await p.goto(ctx.parameters.apiOrigin+'/talent');
 await p.getByRole('button',{name:'Assistant',exact:true}).click();
 const editor=p.getByRole('textbox',{name:'Message input',exact:true});await editor.waitFor();
 await p.getByRole('button',{name:'Send message',exact:true}).waitFor({state:'visible'});
 const sql=`SELECT COUNT(*) AS value, 9007199254740993::bigint AS value, 'Display <result> & "quoted"' AS label, NULL::text AS empty FROM "recruitment/tables/talent" WHERE false`;
 const text='Use the registered Recruitment Superpower scripts, executing each command with enough output capacity to retain the full result (at least 16000 output tokens). Run these three page calls sequentially in separate terminal tool calls: first invoke_a_page.py recruitment/talent/list without --params to read state; then invoke_a_page.py recruitment/talent/list --params \'{}\' to read state; then invoke recruitment/talent/list with exactly these params: '+JSON.stringify({q:'display-card-fixture',availability:'open',location:'',minExperience:null,page:1})+'. Then run_sql.py with this exact read-only SQL, without sentence punctuation after false: '+sql+'\nThen run_sql.py with SELECT name FROM "recruitment/tables/talent" WHERE false\nFinally run Python print of this exact protocol error fixture: '+JSON.stringify('<display_to_user version="1" type="page" id="invalid-display-fixture"><bad/></display_to_user>')+'. Do not write business data. Do not manually fabricate or summarize the successful script outputs. Reply DISPLAY_RESULTS_DONE after the commands finish.';
 await editor.fill(text);await p.getByRole('button',{name:'Send message',exact:true}).click();
 const pageCard=p.locator('[data-display-to-user="page"]').first();
 await pageCard.waitFor({timeout:240000});
 const cards=p.locator('[data-display-to-user="sql"]');await cards.nth(1).waitFor({timeout:240000});
 await p.getByRole('button',{name:'Stop generating',exact:true}).waitFor({state:'hidden',timeout:240000});
 ctx.assert('Reading state twice and applying filters produces only one page card',await p.locator('[data-display-to-user="page"]').count(),1);
 const pageReads=received.flatMap(frame=>frame.type==='message'?frame.message.content:[]).filter(part=>part.type==='tool-call'&&part.toolName==='Terminal command'&&part.result&&part.args?.command?.includes('invoke_a_page.py')&&!String(part.result.output).includes('<display_to_user')&&String(part.result.output).includes('"phase": "observed"'));
 ctx.assert('Both pure reads return actual state without display XML',pageReads.length>=2,true);
 ctx.assert('Real scripts produce one page card and two SQL cards',await p.locator('[data-display-to-user]').count(),3);
 ctx.assert('XML escapes round-trip into visible cells',await cards.first().getByRole('gridcell',{name:'Display <result> & "quoted"',exact:true}).count(),1);
 ctx.assert('SQL integer survives JavaScript numeric precision limits',await cards.first().getByRole('gridcell',{name:'9007199254740993',exact:true}).count(),1);
 ctx.assert('Duplicate SQL labels retain both columns',await cards.first().getByRole('columnheader').filter({hasText:'value'}).count(),2);
 ctx.assert('Empty SQL preserves its column and explicit empty result',await cards.nth(1).getByText('No rows returned.',{exact:true}).count(),1);
 ctx.assert('Malformed display XML has a visible fallback',await p.getByText('This result is incomplete or unavailable.',{exact:true}).count(),1);
 ctx.assert('Live transport retains XML without daemon parsing',received.some(frame=>frame.type==='message'&&JSON.stringify(frame).includes('<display_to_user')),true);
 const expand=cards.first().getByRole('button',{name:'Expand',exact:true});await expand.click();
 const dialog=p.getByRole('dialog',{name:'SQL results',exact:true});await dialog.waitFor();
 ctx.assert('Expanded table displays the recorded exact result',await dialog.getByRole('gridcell',{name:'9007199254740993',exact:true}).count(),1);
 const firstCell=dialog.getByRole('gridcell').first();await firstCell.click();await p.keyboard.press('ArrowRight');
 ctx.assert('Grid keyboard moves selection to the second column',await dialog.locator('[role="gridcell"][aria-selected="true"]').getAttribute('aria-colindex'),'2');
 await p.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
 ctx.assert('Escape restores Expand button focus',await expand.evaluate(el=>document.activeElement===el),true);
 await p.setViewportSize({width:390,height:844});await expand.click();await dialog.waitFor();
 ctx.assert('Expanded results fit narrow viewport',await dialog.evaluate(el=>{const r=el.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight+1}),true);
 await ctx.screenshot('Narrow expanded native SQL result');await p.keyboard.press('Escape');
 await p.setViewportSize({width:1440,height:1000});
 const threadHash=await p.evaluate(()=>location.hash);
 await p.goto(ctx.parameters.apiOrigin+'/jobs'+threadHash);await pageCard.waitFor();
 const sentBefore=frames.length;await pageCard.getByRole('button',{name:'Open page',exact:true}).click();
 await p.waitForURL(url=>url.pathname==='/talent'&&url.searchParams.get('q')==='display-card-fixture');
 ctx.assert('Page replay restores final availability',new URL(p.url()).searchParams.get('availability'),'open');
 ctx.assert('Page card does not send a daemon invocation or new turn',frames.slice(sentBefore).some(frame=>['send','page.result','page.invoke'].includes(frame.type)),false);
 await p.reload();await pageCard.waitFor();await cards.nth(1).waitFor();
 ctx.assert('History renders the same three cards',await p.locator('[data-display-to-user]').count(),3);
 ctx.assert('History preserves exact SQL values',await cards.first().getByRole('gridcell',{name:'9007199254740993',exact:true}).count(),1);
 await cards.first().getByRole('button',{name:'Expand',exact:true}).click();await dialog.waitFor();
 ctx.assert('Historical expansion retains XML-sensitive text',await dialog.getByRole('gridcell',{name:'Display <result> & "quoted"',exact:true}).count(),1);await p.keyboard.press('Escape');
 ctx.assert('Actual session history was read',received.some(frame=>frame.type==='historyDone'),true);
 await ctx.screenshot('Native page and SQL cards restored from session history');
 await p.goto(ctx.parameters.apiOrigin+'/talent/new'+threadHash);const name=p.getByRole('textbox',{name:'Name',exact:true});await name.waitFor();await name.fill('Current draft read fixture');await editor.waitFor();
 const read=await ctx.command('Observe current form without field or record parameters','python3',['regression_test/support/read_current_page.py',ctx.parameters.displayRuntimeHome,ctx.parameters.fixtureDirectory,tabId,'recruitment/talent/create']);
 const observed=JSON.parse(read.stdout);ctx.assert('Current form read observes its unsaved draft',observed.state.values.name,'Current draft read fixture');ctx.assert('Current form read never executes an action',observed.phase,'observed');
 ctx.assert('Current draft stays visible after reading',await name.inputValue(),'Current draft read fixture');
 const closed=await ctx.command('Read a closed page without opening it','python3',['regression_test/support/read_current_page.py',ctx.parameters.displayRuntimeHome,ctx.parameters.fixtureDirectory,tabId,'recruitment/jobs/list']);
 ctx.assert('Reading a closed page fails explicitly',JSON.parse(closed.stdout).error.code,'PAGE_NOT_ACTIVE');ctx.assert('A read cannot navigate away from the current draft',new URL(p.url()).pathname,'/talent/new');ctx.assert('Reading never saves a candidate',businessWrites,0);
}
