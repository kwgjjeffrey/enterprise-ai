import fs from 'node:fs';
import path from 'node:path';
import {authorize} from '../../support/identity_production_environment.mjs';
export const USECASE={name:'Readable personal namespaces in production',description:'Use temporary assets owned by a short-lived acceptance account. Verify real API namespace, semantic tree and SQL preview, protected shared data, canonical page prompt capsules, source snapshot retrieval, reload and narrow width. No real user asset is modified.'};
export const META={id:'ats.auth.readable-user-id.production',module:'auth/identity',suite:'production',surface:'gui',priority:'critical',origin:'requirement',status:'trial',effects:'read-only',locks:[],cost:'normal',affectedPaths:['server/src/auth','frontend/src/features/semantics','frontend/src/features/pages']};
export const REQUIREMENTS={production:{state:'ready'}};
export async function run(ctx){
 const p=ctx.page,r=ctx.resources.production,v=JSON.parse(fs.readFileSync(path.join(r.privateDirectory,'assets.json'),'utf8'));
 await authorize(p,r);await p.context().grantPermissions(['local-network-access'],{origin:r.origin});await p.setViewportSize({width:1400,height:950});
 await p.goto(r.origin+'/semantics?asset='+encodeURIComponent(v.table.assetPath)+'&tab=data');
 const ns=await p.evaluate(async()=>await (await fetch('/api/user-tables/namespace')).json());ctx.assert('Physical schema uses immutable readable ID',ns.physicalSchema,'u_'+r.actorId);ctx.assert('Personal semantics uses that same ID',ns.assetDirectory,'users/'+r.actorId+'/tables');
 await p.getByRole('heading',{name:v.name,exact:true}).waitFor();await p.getByRole('grid',{name:'Table data preview'}).getByText('87.125',{exact:true}).waitFor();
 ctx.assert('Actual API data is visible in the personal table',await p.getByRole('grid',{name:'Table data preview'}).getByText('87.125',{exact:true}).count(),1);
 ctx.assert('Readable account appears in the resource tree',await p.getByRole('tree',{name:'Semantic asset directories'}).getByText(r.actorId,{exact:true}).count(),1);
 await p.getByRole('tab',{name:'Tables',exact:true}).click();await p.getByRole('tab',{name:'Tables',exact:true}).and(p.locator('[aria-selected="true"]')).waitFor();ctx.assert('Type filter stays an expanded tab',await p.getByRole('tab',{name:'Tables',exact:true}).getAttribute('aria-selected'),'true');
 const socketReady=p.waitForEvent('websocket',{predicate:socket=>socket.url().includes('/api/chat')}).then(socket=>socket.waitForEvent('framereceived',{predicate:event=>typeof event.payload==='string'&&event.payload.includes('"type":"ready"')}));
 await p.getByRole('button',{name:'Update data',exact:true}).click();await socketReady;ctx.assert('Codex App Server accepts the readable account context',true,true);await p.locator('.structured-prompt-editor').waitFor();ctx.assert('Update prompt uses the canonical owned table',await p.locator('.structured-prompt-editor').textContent().then(t=>t.includes(v.table.assetPath)),true);
 await p.goto(r.origin+'/semantics?asset=recruitment%2Ftables%2Fapplications');await p.getByRole('heading',{name:'applications',exact:true}).waitFor();ctx.assert('Shared system table has no update entry',await p.getByRole('button',{name:'Update data',exact:true}).count(),0);
 await p.goto(r.origin+'/mf/'+v.page.assetPath);const frame=p.frameLocator('iframe[title="User page"]');await frame.getByRole('heading',{name:'Talent Explorer',exact:true}).waitFor();
 await p.getByRole('button',{name:'Give it to agent',exact:true}).click();await p.getByRole('textbox',{name:'User instruction',exact:true}).fill('Read this page.');
 ctx.assert('Page semantics capsule contains readable canonical path',await p.locator('.prompt-reference').filter({hasText:v.page.assetPath}).count()>0,true);
 await p.reload();await frame.getByRole('heading',{name:'Talent Explorer',exact:true}).waitFor();ctx.assert('Reload preserves canonical page identity',new URL(p.url()).pathname,'/mf/'+v.page.assetPath);
 await p.getByRole('button',{name:'Build another one',exact:true}).click();await p.getByRole('textbox',{name:'User instruction',exact:true}).waitFor();ctx.assert('Build prompt includes the source fork command',await p.locator('.structured-prompt-editor').textContent().then(t=>t.includes('fork')&&t.includes(v.page.assetPath)),true);
 const source=await p.evaluate(async asset=>(await fetch('/api/pages/source',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({asset_path:asset})})).status,v.page.assetPath);ctx.assert('Same canonical page has a retrievable authored source snapshot',source,200);
 await p.setViewportSize({width:390,height:844});ctx.assert('Existing shell fits narrow width',await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await ctx.screenshot('Readable personal page and prompt capsule');
 await p.setViewportSize({width:1400,height:950});const legacy='users/49730002-8f0a-495c-99ee-90d2db50b1d0/pages/application-funnel',canonical='users/yuzhyuan/pages/application-funnel';
 await p.goto(r.origin+'/mf/'+legacy+'#identity-check');await p.waitForURL(url=>url.pathname==='/mf/'+canonical);await p.frameLocator('iframe[title="User page"]').getByRole('heading',{name:'Application funnel',exact:true}).waitFor();ctx.assert('Historical workspace link keeps its hash after canonical redirect',new URL(p.url()).hash,'#identity-check');
 await p.goto(r.origin+'/pages/'+legacy);await p.waitForURL(url=>url.pathname==='/pages/'+canonical);await p.getByRole('heading',{name:'Application funnel',exact:true}).waitFor();ctx.assert('Historical standalone page redirects to the same canonical identity',new URL(p.url()).pathname,'/pages/'+canonical);
}
