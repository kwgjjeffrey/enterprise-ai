import {readFileSync, writeFileSync} from 'node:fs';
import {pages} from '../src/lib/pages/catalog';
import {surfaceEntries} from '../src/lib/pages/schema';
import {viewRoute} from '../src/lib/pages/routes';
// These are concrete read/render boundaries, not mutation success coverage.
const previous=JSON.parse(readFileSync('tracing/registry.json','utf8'));
const operations: any[]=[];
for(const page of pages){
 if(page.browser_only)continue;
 for(const [view,definition] of surfaceEntries(page)){
  const id='ats.gui.'+page.asset_path.replace('recruitment/','').replaceAll('/','.')+'.'+view;
  const route=viewRoute(page,view),editor=!!page.editors?.[view];
  const section=route.startsWith('/applications/')?'/applications':'/'+route.split('/')[1];
  let steps:any[]=[{selector:`[data-trace-nav][href="${section}"]`,unless:`[data-trace-surface="${id}"]`}];
  if(route.endsWith('/new'))steps=[{selector:'[data-trace-nav][aria-controls="create-options"]',unless:`[data-trace-surface="${id}"]`},{selector:`[data-trace-nav][href="${route}"]`,unless:`[data-trace-surface="${id}"]`}];
  if(route.includes(':'))steps.push({selector:`#main-content a[data-trace-nav][href*="${section}/"]`,unless:`[data-trace-surface="${id}"]`});
  if(definition.navigation?.tab)steps.push({selector:`[data-trace-nav][data-trace-tab="${definition.navigation.tab}"]`,unless:`[data-trace-surface="${id}"]`});
  const entry={kind:'gui',page:page.display_name,target:id,selector:`[data-trace-surface="${id}"]`,match:{routes:[route,...definition.aliases??[]],navigation:definition.navigation??{},editor},locator:{kind:'region',region:id,steps:editor?[]:steps,unavailable:'Open the required record or editor first. Preview never submits or creates business data.'}};
  operations.push({id,description:`Open ${page.display_name} / ${view}: ${definition.description}`,owner:'frontend',status:'candidate',entry,completion:{success:'Selected surface data settled and visible React content committed',failure:'Required read failed or render deadline elapsed',cancelled:'Superseded by navigation'},source:{path:'frontend/src/lib/performance.ts',function:'observePageCommit'}});
  if(!editor&&definition.mode!=="form"&&Object.values(definition.params.properties).some(f=>['search','select'].includes(f.ui?.widget??''))&&!route.includes(':'))operations.push({id:id+'.filter',description:`Search/filter ${page.display_name}; includes debounce and committed results`,owner:'frontend',status:'candidate',entry:{...entry,selector:`[data-trace-surface="${id}"] .directory-toolbar`,locator:{...entry.locator,kind:"control"}},completion:{success:'Filter debounce, read and rendered results completed',failure:'Read failed or render deadline elapsed',cancelled:'Superseded by another input'},source:{path:'frontend/src/components/page-filters.tsx',function:'PageFilters'}});
 }
}
const registry=JSON.parse(readFileSync('tracing/registry.json','utf8'));
registry.operations=[...registry.operations.filter((o:any)=>!o.id.startsWith('ats.gui.')), ...operations.map(operation=>({...operation,status:previous.operations.find((old:any)=>old.id===operation.id)?.status??'candidate'}))];
writeFileSync('tracing/registry.json',JSON.stringify(registry,null,2)+'\n');
console.log(`Registered ${operations.length} concrete surface/filter operations; candidate until browser verification.`);
