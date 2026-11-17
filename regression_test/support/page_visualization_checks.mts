import assert from 'node:assert/strict';
import {test} from 'node:test';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const root=resolve(process.argv[2]),load=(file:string)=>import(pathToFileURL(resolve(root,file)).href);
const {report}=await load('src/page.viz.ts');
const {page}=await load('src/page.schema.ts');
const {assertSqlViz,vizView,sameDeclaration}=await load('node_modules/@recruitment/page/src/viz/page-schema.ts');
const {compileBlock,runBlock}=await load('node_modules/@recruitment/page/src/viz/compile-query.ts');
const {sqlRows}=await load('node_modules/@recruitment/page/src/viz/sql-source.ts');
const {defaults,accept,provide}=await load('node_modules/@recruitment/page/src/contracts/contract.ts');
const {block,viz}=await load('node_modules/@recruitment/page/src/viz/definition.ts');
const view=page.views.main;
test('mother SQL channels drive canonical filters and actual observation',()=>{
 const p=defaults(view);assert.equal(p.status,'');assert.equal(p.period,'last_90d');
 assert.throws(()=>accept(view,p,{department:'x'.repeat(121)}));
 const query=compileBlock(report,report.blocks[0],{...p,department:"O'Reilly"});
 assert(query.includes("O''Reilly"));assert(query.includes('"recruitment/tables/applications"'));assert(!query.includes('"status" ='));
 const empty=Object.fromEntries(report.blocks.map((b:any)=>[b.id,b.mark==='stat'?0:[]]));assert.deepEqual(provide(view,empty),empty);
});
test('SQL envelopes reject truncation/duplicate labels/malformed rows, retaining empty schemas',()=>{
 const empty={columns:[{name:'n',type:'INT8'}],rows:[],rowCount:0,truncated:false,limit:200};
 assert.deepEqual(sqlRows(empty),[]);assert.throws(()=>sqlRows({...empty,truncated:true}));
 assert.throws(()=>sqlRows({...empty,columns:[...empty.columns,...empty.columns]}));assert.throws(()=>sqlRows({...empty,rows:[[1,2]]}));
});
test('invalid result columns, duplicated IDs and aliases fail before publication',()=>{
 const missing=structuredClone(report);missing.blocks[0].value.rel_column='missing';missing.blocks[0].value.agg='sum';assert.throws(()=>assertSqlViz(missing),/unknown SQL result/);
 const duplicate=structuredClone(report);duplicate.blocks.push(duplicate.blocks[0]);assert.throws(()=>assertSqlViz(duplicate),/Duplicate/);
 const aliases=structuredClone(report);aliases.blocks.at(-1).columns[1].as='job_title';assert.throws(()=>assertSqlViz(aliases),/duplicate output alias/);
});
test('empty SQL aggregate null remains null in both chart and Agent protocol',async()=>{
 const def=viz({description:'Nullable aggregate.',data_source:{kind:'sql',sql:'SELECT amount FROM "users/example/tables/orders"',verified_columns:{amount:'number'}},blocks:[block.stat({id:'sum',title:'Total',value:{agg:'sum',rel_column:'amount',label:'Total'}})]});
 const result=await runBlock(def,def.blocks[0],{},async()=>[{amount:null}]);assert.equal(result,null);assert.deepEqual(provide(vizView(def),{sum:result}),{sum:null});
});

test('API object-key ordering does not change a declaration, while constraints still matter',()=>{
 const node={type:'string',description:'Department',default:'',maxLength:120};
 assert(sameDeclaration(node,{maxLength:120,default:'',description:'Department',type:'string'}));
 assert(!sameDeclaration(node,{...node,maxLength:121}));
 const bad=structuredClone(report);bad.params.department.widget='date';assert.throws(()=>vizView(bad),/No portable visualization filter/);
 bad.params.department.widget=undefined;bad.params.department.enumSource={fn:'unknown'};assert.throws(()=>vizView(bad),/Dynamic visualization choices/);
});
