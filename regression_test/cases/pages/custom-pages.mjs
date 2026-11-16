export const USECASE={name:'Own Custom pages directory',description:'Use two real fixture identities to check owner-only catalogs, then open the published MF page from ATS navigation. Verify version de-duplication, sidebar/breadcrumb/current item, keyboard navigation, refresh/reload, error recovery, empty state and narrow width.'};
export const META={id:'ats.pages.custom-directory',module:'pages/custom-directory',surface:'gui',priority:'critical',origin:'requirement',status:'trial',effects:'read-only',locks:['read:mf-fixture'],cost:'normal',affectedPaths:['frontend/src/features/pages','frontend/src/main.tsx']};
export const REQUIREMENTS={api:{state:'ready'},database:{state:'migrated'},fixtures:{state:'ready'}};
export async function run(ctx){
 const p=ctx.page;
 const checked=await ctx.command('Read owner and unrelated user page catalogs','python3',['regression_test/support/custom_pages_checks.py','--database-url',ctx.parameters.databaseUrl,'--api-origin',ctx.resources.api.origin,'--fixture-directory',ctx.resources.fixtures.directory]);
 ctx.assert('Real owner and unrelated identities remain separate',checked.code,0);const expected=JSON.parse(checked.stdout).publishedNames;
 await p.setViewportSize({width:1360,height:900});await p.goto(ctx.resources.api.origin+'/custom-pages#catalog-state=keep');
 const list=p.getByRole('list',{name:'Your custom pages'});await list.waitFor();
 ctx.assert('Versions appear as one entry per published page',await list.getByRole('link').count(),expected.length);
 ctx.assert('Main navigation exposes the Custom pages folder',await p.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Custom pages',exact:true}).getAttribute('aria-current'),'page');
 ctx.assert('Sidebar includes the same owned pages',await p.getByRole('group',{name:'Custom pages',exact:true}).getByRole('link').count(),expected.length);
 const entry=list.getByRole('link').filter({hasText:'talent-explorer'});await entry.focus();await p.keyboard.press('Enter');
 const frame=p.frameLocator('iframe[title="User page"]');await frame.getByRole('heading',{name:'Talent Explorer',exact:true}).waitFor();
 ctx.assert('Keyboard opens the actual published MF page',new URL(p.url()).pathname.endsWith('/pages/talent-explorer'),true);
 ctx.assert('Navigation keeps the chat hash',new URL(p.url()).hash,'#catalog-state=keep');
 ctx.assert('The selected sidebar page is highlighted',await p.getByRole('group',{name:'Custom pages',exact:true}).getByRole('link',{name:'talent-explorer',exact:true}).getAttribute('aria-current'),'page');
 ctx.assert('Breadcrumb returns to the owning directory',await p.getByRole('navigation',{name:'Breadcrumb'}).getByRole('link',{name:'Custom pages',exact:true}).count(),1);
 await p.reload();await frame.getByRole('heading',{name:'Talent Explorer',exact:true}).waitFor();await p.getByRole('navigation',{name:'Breadcrumb'}).getByRole('link',{name:'Custom pages',exact:true}).click();await list.waitFor();
 await p.route('**/api/pages/builds',r=>r.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'Directory unavailable'})}));await p.getByRole('button',{name:'Refresh',exact:true}).click();await p.getByRole('alert').waitFor();ctx.assert('Catalog failure is visible',await p.getByRole('alert').textContent(),'Directory unavailable');
 await p.unroute('**/api/pages/builds');await p.getByRole('button',{name:'Refresh',exact:true}).click();await list.waitFor();ctx.assert('Refresh recovers the real owner catalog',await list.getByRole('link').count(),expected.length);
 await p.route('**/api/pages/builds',r=>r.fulfill({contentType:'application/json',body:JSON.stringify({builds:[]})}));await p.getByRole('button',{name:'Refresh',exact:true}).click();await p.getByRole('heading',{name:'No custom pages yet',exact:true}).waitFor();ctx.assert('Empty catalog has no stale sidebar pages',await p.getByRole('group',{name:'Custom pages',exact:true}).count(),0);
 await p.unroute('**/api/pages/builds');await p.getByRole('button',{name:'Refresh',exact:true}).click();await list.waitFor();
 await p.setViewportSize({width:390,height:844});ctx.assert('Narrow directory has no document overflow',await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await ctx.screenshot('Custom pages on narrow screen');
 await p.reload();await list.waitFor();ctx.assert('Reload restores the owner directory',await list.getByRole('link').count(),expected.length);
}
