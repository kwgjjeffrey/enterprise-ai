export const USECASE={name:'Preserve long display records and the shared SQL catalog grid',description:'After the display-to-user native case, reopen its actual isolated session, execute a read-only query whose XML record exceeds 12000 characters and verify live/history rendering. Exercise expanded column resizing, then the shared catalog SQL preview at desktop and narrow widths. Uses actual API responses; no recruiting writes.'};
export const META={
  "id": "ats.chat.display-compatibility",
  "module": "chat/display-to-user/compatibility",
  "surface": "gui",
  "priority": "normal",
  "origin": "acceptance-gap",
  "status": "active",
  "effects": "isolated-write",
  "locks": [
    "write:chat-fixture"
  ],
  "cost": "slow",
  "affectedPaths": [
    "frontend/src/components/sql-result-grid.tsx",
    "frontend/src/features/semantics",
    "skill/recruitment-superpower/local-runtime/src/items.rs"
  ],
  "statusReason": "Reviewed Run 20261119T084827Z-640d2dd6: eight assertions verified a native XML record above 14000 characters in live/history, keyboard column resizing, and the real shared catalog preview at narrow width."
};
export const REQUIREMENTS={api:{state:'ready'},fixtures:{state:'ready'},semantics:{state:'ready'}};
export async function run(ctx){
 const history=await ctx.command('Find only the owned fixture session metadata','python3',['-c','import sqlite3,sys;db=sqlite3.connect("file:"+sys.argv[1]+"/runtime.sqlite3?mode=ro",uri=True);row=db.execute("SELECT thread_id FROM operation_audit WHERE operation=\'action.sql\' AND thread_id IS NOT NULL ORDER BY id DESC LIMIT 1").fetchone();print(row[0] if row else "")',ctx.parameters.displayRuntimeHome]);
 const thread=history.stdout.trim();if(!thread)ctx.block('Run the native display-to-user case in the owned fixture runtime first.');
 const p=ctx.page,received=[];
 p.on('websocket',ws=>{if(ws.url().includes('/api/chat'))ws.on('framereceived',e=>{try{received.push(JSON.parse(String(e.payload)));}catch{}});});
 await p.goto(ctx.parameters.apiOrigin+'/recruitment/talent#thread='+thread);await p.getByRole('button',{name:'Assistant',exact:true}).click();
 const cards=p.locator('[data-display-to-user="sql"]');await cards.first().waitFor();const previous=await cards.count();
 const editor=p.getByRole('textbox',{name:'Message input',exact:true});await editor.waitFor();
 const program='import os,subprocess\nquery="SELECT COUNT(*) AS total FROM \\\"recruitment/tables/talent\\\" WHERE false /*"+"x"*14000+"*/"\nsubprocess.run([os.environ["RECRUITMENT_PYTHON"],os.environ["RECRUITMENT_SKILL_DIR"]+"/action/run_sql.py",query],check=True)';
 await editor.fill('Execute this Python program with the registered interpreter and an output capacity of at least 16000 tokens, preserving its full stdout. It runs only read-only SQL. Do not summarize or hand-author the display record. Program:\n'+program+'\nReply LONG_DISPLAY_DONE after it succeeds.');await p.getByRole('button',{name:'Send message',exact:true}).click();
 await cards.nth(previous).waitFor({timeout:180000});await p.getByRole('button',{name:'Stop generating',exact:true}).waitFor({state:'hidden',timeout:180000});
 const large=cards.nth(previous);ctx.assert('Long output produces an additional live SQL card',await cards.count(),previous+1);
 ctx.assert('The complete XML record crosses the old daemon cutoff',received.some(frame=>frame.type==='message'&&JSON.stringify(frame).includes('<display_to_user')&&JSON.stringify(frame).length>14000),true);
 ctx.assert('Long result still renders its actual count',await large.getByRole('gridcell',{name:'0',exact:true}).count(),1);
 await large.getByRole('button',{name:'Expand',exact:true}).click();const dialog=p.getByRole('dialog',{name:'SQL results',exact:true});await dialog.waitFor();
 const header=dialog.getByRole('columnheader').first();const width=await header.evaluate(el=>el.getBoundingClientRect().width);await header.click();await p.keyboard.press('Meta+ArrowRight');
 ctx.assert('Existing grid keyboard resizes the result column',await header.evaluate(el=>el.getBoundingClientRect().width),width+10);await p.keyboard.press('Escape');
 await p.reload();await cards.nth(previous).waitFor();ctx.assert('Long record is also complete in actual session history',await cards.nth(previous).getByRole('gridcell',{name:'0',exact:true}).count(),1);
 await p.getByRole('button',{name:'Close assistant',exact:true}).click();
 await p.goto(ctx.parameters.apiOrigin+'/semantics?type=table&asset=recruitment%2Ftables%2Ftalent&tab=data');
 const preview=p.getByRole('grid',{name:'Table data preview',exact:true});await preview.waitFor();await preview.getByRole('columnheader').first().waitFor();
 ctx.assert('Catalog still renders the shared SQL column metadata',await preview.getByRole('columnheader').count()>0,true);
 const previewHeader=preview.getByRole('columnheader').first();const catalogWidth=await previewHeader.evaluate(el=>el.getBoundingClientRect().width);await previewHeader.click();await p.keyboard.press('Meta+ArrowRight');ctx.assert('Catalog retains column resizing',await previewHeader.evaluate(el=>el.getBoundingClientRect().width),catalogWidth+10);
 await p.setViewportSize({width:390,height:844});ctx.assert('Shared catalog grid fits the narrow screen',await preview.evaluate(el=>{const r=el.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1}),true);await ctx.screenshot('Shared SQL catalog preview on narrow screen');
}
