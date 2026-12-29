import fs from 'node:fs';
export const USECASE={name:'Chat image paste, semantic mentions and grouped tool calls',description:'Use the real signed-in API, Semantics catalog and local Codex App Server. Verify searchable @ selection/error/retry/empty/keyboard/Escape, image paste/preview/removal and a native vision turn larger than the old socket limit, grouped real tools, and image/tool history after reload. Read metadata only; no recruiting mutations.'};
export const META={id:'ats.chat.interactions',module:'chat/interactions',surface:'gui',priority:'critical',origin:'requirement',status:'active',statusReason:'Reviewed Run 20261119T071358Z-44f414b3 round 20261119T071521Z-a17511d0: native vision, exact semantic reference, grouped real tools and history verified; initial preview hit-target failure retained and repaired.',effects:'isolated-write',locks:['write:chat-fixture'],cost:'slow',affectedPaths:['frontend/src/features/chat','frontend/src/components/assistant-ui','skill/recruitment-superpower/local-runtime/src/codex.rs']};
export const REQUIREMENTS={api:{state:'ready'},fixtures:{state:'ready'},semantics:{state:'ready'}};
export async function run(ctx){
 const p=ctx.page,frames=[];
 p.on('websocket',ws=>{if(ws.url().includes('/api/chat'))ws.on('framesent',event=>{try{const frame=JSON.parse(String(event.payload));if(frame.type==='send')frames.push(frame);}catch{}});});
 await p.goto(ctx.parameters.apiOrigin+'/recruitment/talent');await p.getByRole('button',{name:'Assistant',exact:true}).click();
 const editor=p.getByRole('textbox',{name:'Message input',exact:true});await editor.waitFor();
 await p.route('**/api/semantics/catalog',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'Mention fixture failure'})}));
 await editor.pressSequentially('@');const picker=p.getByRole('dialog',{name:'Reference an object',exact:true});await picker.waitFor();await picker.getByRole('button',{name:'Assets',exact:true}).click();
 await picker.getByRole('alert').filter({hasText:'Mention fixture failure'}).waitFor();ctx.assert('Catalog failure remains visible',await picker.getByRole('button',{name:'Retry',exact:true}).count(),1);
 await p.unroute('**/api/semantics/catalog');await picker.getByRole('button',{name:'Retry',exact:true}).click();
 const search=picker.getByRole('combobox',{name:'Search objects and assets',exact:true});await search.fill('no-asset-fixture-97ac');await picker.getByText('No matches.',{exact:true}).waitFor();
 await search.press('Escape');await picker.waitFor({state:'hidden'});await p.waitForFunction(()=>document.activeElement?.classList.contains('structured-prompt-editor'));ctx.assert('Escape restores editor focus',await editor.evaluate(el=>document.activeElement===el),true);
 await editor.press('Meta+a');await editor.press('Backspace');
 const image=fs.readFileSync(ctx.parameters.chatImageFixture).toString('base64');
 async function paste(){await editor.evaluate((el,image)=>{const file=new File([Uint8Array.from(atob(image),c=>c.charCodeAt(0))],'chat-fixture.png',{type:'image/png'});const clipboardData=new DataTransfer();clipboardData.items.add(file);el.dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true}));},image);}
 await paste();const preview=p.getByRole('button',{name:'Preview chat-fixture.png',exact:true});await preview.waitFor();
 ctx.assert('Image-only composer can send',await p.getByRole('button',{name:'Send message',exact:true}).isDisabled(),false);
 await preview.click();const dialog=p.getByRole('dialog',{name:'Preview chat-fixture.png',exact:true});await dialog.waitFor();ctx.assert('Preview decodes the actual image',await dialog.getByRole('img').evaluate(img=>img.naturalWidth),300);await p.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
 await p.getByRole('button',{name:'Remove chat-fixture.png',exact:true}).click();ctx.assert('Remove restores the empty composer',await p.getByRole('button',{name:'Send message',exact:true}).isDisabled(),true);
 await paste();await editor.pressSequentially('Name the three large colors from left to right in this image. Reply with only their names.');await p.getByRole('button',{name:'Send message',exact:true}).click();
 await p.getByRole('button',{name:'Stop generating',exact:true}).waitFor({state:'hidden',timeout:120000});
 const reply=await p.locator('[data-slot="aui_assistant-message-content"]').last().textContent();ctx.assert('Real Codex vision receives all three colors',/red[\s\S]*green[\s\S]*blue/i.test(reply),true);
 ctx.assert('Browser sends a native image attachment',frames[0].images[0].url.startsWith('data:image/png;base64,'),true);ctx.assert('Image turn exceeds the former 64 KiB limit',frames[0].images[0].url.length>65536,true);
 await p.reload();await editor.waitFor();await p.locator('[data-role="user"] img').first().waitFor();ctx.assert('Codex history retains the user image',await p.locator('[data-role="user"] img').first().evaluate(img=>img.naturalWidth),300);
 await editor.pressSequentially('@');await picker.waitFor();await picker.getByRole('button',{name:'Assets',exact:true}).click();await search.fill('application_funnel_events');await picker.getByRole('option').first().waitFor();
 await p.setViewportSize({width:390,height:844});ctx.assert('Mention popup fits a narrow screen',await picker.evaluate(el=>{const r=el.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1}),true);
 await search.press('ArrowDown');await search.press('Enter');await picker.waitFor({state:'hidden'});await editor.locator('[data-kind="semantic"]').waitFor();
 await editor.pressSequentially(' Read this asset definition with Recruitment Superpower, then read recruitment/tables/talent in a separate tool call. Do not run SQL or write records. Reply ATS_MENTION_CHECKED after both reads.');
 await p.getByRole('button',{name:'Send message',exact:true}).click();await p.getByRole('button',{name:'Stop generating',exact:true}).waitFor({state:'hidden',timeout:180000});
 ctx.assert('Mention projects the exact selected asset path',frames[1].text.includes('recruitment/tables/application_funnel_events'),true);
 ctx.assert('Agent handles the semantic reference',/ATS_MENTION_CHECKED/.test(await p.locator('[data-slot="aui_assistant-message-content"]').last().textContent()),true);
 const groups=p.locator('[data-slot="tool-group-trigger"]');await groups.first().waitFor();
 ctx.assert('At least two real tools share one disclosure',(await groups.allTextContents()).some(text=>/[2-9]\d* tool calls/.test(text)),true);
 ctx.assert('Tool groups start collapsed',await groups.first().getAttribute('aria-expanded'),'false');await groups.first().click();await p.locator('[data-slot="tool-fallback-trigger"]').first().waitFor();ctx.assert('Expanded group preserves individual tools',await p.locator('[data-slot="tool-fallback-trigger"]').count()>1,true);await ctx.screenshot('Grouped real tools and referenced asset');
 await groups.first().click();await p.reload();await editor.waitFor();await groups.first().waitFor();ctx.assert('Restored history uses the same collapsed group',await groups.first().getAttribute('aria-expanded'),'false');ctx.assert('Image survives later turns and reload',await p.locator('[data-role="user"] img').count(),1);
}
