export const USECASE={name:"Agent Apps directory and legacy Page links",description:"Check real account isolation, navigate by keyboard from the public launcher and legacy URL, check declared components and a disabled empty selection, then exercise refresh, empty state, failure recovery and narrow width."};
export const META={
  "id": "ats.pages.custom-directory",
  "module": "pages/custom-directory",
  "surface": "gui",
  "priority": "critical",
  "origin": "requirement",
  "status": "active",
  "effects": "read-only",
  "locks": [
    "read:mf-fixture"
  ],
  "cost": "normal",
  "affectedPaths": [
    "frontend/src/features/pages",
    "frontend/src/Workspace.tsx",
    "server/src/agent_apps"
  ],
  "statusReason": "Reviewed Run 20261227T161019Z-8695c97a Round 1. All 15 assertions passed on the separate-account catalog, MF reload, launcher, legacy link, disabled state, refresh recovery and narrow layout. Read-only fixture."
};
export const REQUIREMENTS={api:{state:"ready"},database:{state:"migrated"},fixtures:{state:"ready"}};
export async function run(ctx){
 const p=ctx.page;
 const checked=await ctx.command('Read owner and unrelated user app catalogs','python3',['regression_test/support/custom_pages_checks.py','--database-url',ctx.parameters.databaseUrl,'--api-origin',ctx.resources.api.origin,'--fixture-directory',ctx.resources.fixtures.directory]);
 ctx.assert('Real owner and unrelated identities remain separate',checked.code,0);
 const {page:expected,count}=JSON.parse(checked.stdout);
 await p.setViewportSize({width:1360,height:900});await p.goto(ctx.resources.api.origin+'/custom-pages#catalog-state=keep');
 const list=p.getByRole('list',{name:'Your apps'});
 await list.waitFor();
 ctx.assert('Legacy URL opens the current catalog without duplicate versions',await list.getByRole('link').count(),count);
 await p.getByRole('button',{name:/Switch apps/}).first().click();
 const menu=p.getByRole('menu');
 await menu.getByText('Agent Apps',{exact:true}).waitFor();
 ctx.assert('App switcher exposes Agent Apps',await menu.getByText('Agent Apps',{exact:true}).count(),1);
 await p.keyboard.press('Escape');
 await p.getByRole('button',{name:'New app',exact:true}).click();
 const picker=p.getByRole('dialog');
 const build=picker.getByRole('button',{name:'Build with agent'});
 await picker.getByRole('checkbox',{name:'Page',exact:true}).uncheck();
 ctx.assert('Empty component choice is disabled',await build.isDisabled(),true);
 await picker.getByRole('checkbox',{name:'Local data & jobs',exact:true}).check();
 ctx.assert('Local data and jobs work without a Page',await build.isEnabled(),true);
 await p.keyboard.press('Escape');
 await list.getByRole('link').filter({hasText:expected.title}).first().waitFor();
 const link=list.locator('a[href^="/mf/'+expected.assetPath+'#"]');
 await link.focus();await p.keyboard.press('Enter');
 const frame=p.frameLocator('iframe[title="User page"]');
 const ready=()=>frame.locator('body').evaluate(()=>!!window.__pageRunner?.instance);
 await frame.locator('title').first().waitFor({state:'attached'});
 await p.getByRole('button',{name:'Share',exact:true}).waitFor();
 ctx.assert('Keyboard opens the actual published MF page',new URL(p.url()).pathname,'/mf/'+expected.assetPath);
 ctx.assert('Navigation keeps the assistant hash',new URL(p.url()).hash,'#catalog-state=keep');
 for (const [part,key] of [['Skill','skill'],['Local data & jobs','local'],['Legacy daemon','daemon']])ctx.assert('Header reflects the published '+part,await p.getByRole('button',{name:part,exact:true}).count(),Number(!!expected[key]));
 const back=p.getByRole('navigation',{name:'Breadcrumb'}).getByRole('link',{name:'Agent Apps',exact:true});
 await back.waitFor();await p.reload();
 await p.getByRole('button',{name:'Share',exact:true}).waitFor();
 await p.waitForFunction(()=>document.querySelector('iframe[title="User page"]')?.contentWindow?.__pageRunner?.instance);
 ctx.assert('Reload mounts the compiled module',await ready(),true);
 await back.click();await list.waitFor();
 ctx.assert('Breadcrumb returns to the public directory',new URL(p.url()).pathname,'/agent-apps');
 const refresh=p.getByRole('button',{name:'Refresh apps',exact:true});
 await p.route('**/api/agent-apps',r=>r.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'Directory unavailable'})}));
 await refresh.click(); await p.getByText('Directory unavailable',{exact:false}).first().waitFor();
 await p.unroute('**/api/agent-apps');await refresh.click();await p.getByText('Directory unavailable',{exact:false}).first().waitFor({state:'hidden'});
 ctx.assert('Refresh recovers the real catalog',await list.getByRole('link').count(),count);
 await p.route('**/api/agent-apps',r=>r.fulfill({contentType:'application/json',body:JSON.stringify({apps:[]})}));
 await refresh.click();await p.getByRole('heading',{name:'No apps yet'}).waitFor();
 ctx.assert('Empty state has no stale app links',await list.count(),0);
 await p.unroute('**/api/agent-apps');await refresh.click();await list.waitFor();
 await p.setViewportSize({width:390,height:844});ctx.assert('Narrow directory has no document overflow',await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await ctx.screenshot('Agent Apps on a narrow screen');
 await p.reload();await list.waitFor();ctx.assert('Reload restores the user directory',await list.getByRole('link').count(),count);
}
