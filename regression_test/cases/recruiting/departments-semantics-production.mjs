import {authorize} from '../../support/department_production_environment.mjs';
export const USECASE={name:'Production department metadata and controlled SQL',description:'With an owned short-lived identity verify published department page/API discovery, the jobs JSONB field, exact fullPath containment through controlled semantic SQL, account visibility and existing Schema/Data/Definition browser preview and reload.'};
export const META={id:'ats.recruiting.departments.semantics.production',module:'delivery/departments',suite:'production',surface:'gui',priority:'critical',origin:'requirement',status:'trial',effects:'read-only',locks:[],cost:'normal',affectedPaths:['semantic-assets/recruitment','server/migrations/0030_departments.sql']};
export const REQUIREMENTS={production:{state:'ready'}};
export async function run(ctx){
 const p=ctx.page,r=ctx.resources.production;await p.setViewportSize({width:1400,height:950});await authorize(p,r);
 const catalog=await p.request.get(r.origin+'/api/semantics/catalog');ctx.assert('Authenticated production discovery',catalog.status(),200);const assets=(await catalog.json()).assets;
 for(const path of ['recruitment/settings/departments','recruitment/api/config/departments','recruitment/api/config/save-department','recruitment/api/config/delete-department'])ctx.assert('Published '+path,assets.some(a=>a.asset_path===path),true);
 const table=assets.find(a=>a.asset_path==='recruitment/tables/jobs');ctx.assert('JSONB path field published',table.columns.some(c=>c.name==='department_ref'&&c.type==='jsonb'),true);
 const configuration=await (await p.request.get(r.origin+'/api/config/departments')).json();
 const sql=`SELECT id,department_ref FROM "recruitment/tables/jobs" WHERE (department_ref->'fullPath') @> '${JSON.stringify([configuration.nodes[0].id])}'::jsonb`;
 const response=await p.request.post(r.origin+'/api/sql/query',{data:{sql},headers:{Origin:r.origin}});ctx.assert('Controlled semantic JSONB query succeeds',response.status(),200);const result=await response.json();ctx.assert('Query exposes declared reference field',result.columns.map(c=>c.name),['id','department_ref']);ctx.assert('Account without job roles sees no unrelated jobs',result.rowCount,0);
 await p.goto(r.origin+'/semantics?asset=recruitment%2Ftables%2Fjobs');await p.getByRole('table',{name:'Table schema',exact:true}).getByText('department_ref',{exact:true}).waitFor();
 await p.getByRole('tab',{name:'Data',exact:true}).click();await p.getByText('0 preview rows · Up to 200 rows. This is a preview, not the total table size.',{exact:true}).waitFor();
 await p.getByRole('grid',{name:'Table data preview',exact:true}).evaluate(el=>el.scrollTo({left:el.scrollWidth}));await p.getByRole('columnheader',{name:/^department_ref/}).waitFor();
 ctx.assert('Data preview preserves columns for empty scoped results',await p.getByRole('columnheader',{name:/^department_ref/}).count(),1);await ctx.screenshot('Production department JSONB table preview');
 await p.getByRole('tab',{name:'Definition',exact:true}).click();await p.locator('.semantic-definition').filter({hasText:'Department snapshot'}).waitFor();await p.reload();await p.getByRole('tab',{name:'Definition',exact:true}).and(p.locator('[aria-selected="true"]')).waitFor();ctx.assert('Definition tab survives reload',new URL(p.url()).searchParams.get('tab'),'definition');
}
