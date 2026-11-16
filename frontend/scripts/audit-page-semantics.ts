/** Audit the Agent-facing business contract, not execution JSON Schema. */
import {strict as assert}from'node:assert';
import {readFile,readdir}from'node:fs/promises';
import {parse}from'yaml';
import {pages}from'../src/lib/pages/catalog';
import {pagePublications}from'../src/lib/pages/publication';
const root=new URL('../../semantic-assets/',import.meta.url),docs=new Map<string,any>();
async function read(dir:URL,prefix=''){for(const entry of await readdir(dir,{withFileTypes:true})){const name=prefix+entry.name;if(entry.isDirectory())await read(new URL(entry.name+'/',dir),name+'/');else if(entry.name.endsWith('.yaml')){const doc=parse(await readFile(new URL(entry.name,dir),'utf8'));if(doc.type==='page')docs.set(name.slice(0,-5),doc);}}}
await read(root);
function inputs(fields:any){for(const field of Object.values(fields??{})as any[]){assert(field.type&&field.description);assert(!field.source);if(field.choices)assert.match(field.choices,/Invoke this page.*state.options/);if(field.fields)inputs(field.fields);if(field.items)inputs({item:field.items});}}
function body(value:any){inputs(value.params);for(const meaning of Object.values(value.returns??{}))assert.equal(typeof meaning,'string');for(const form of value.forms??[])assert(docs.has(form.asset_path));}
for(const [asset,doc]of docs){assert.equal(doc.schema_version,4,asset);assert(!doc.display_name&&!doc.views&&!doc.page,asset);body(doc);for(const part of Object.values(doc.sections??{}))body(part);assert(!JSON.stringify(doc).includes('stageHistory'));}
for(const page of pages)if(!page.browser_only)for(const path of Object.keys(pagePublications(page)))assert(docs.has(path));
const talent=docs.get('recruitment/talent/detail'),application=docs.get('recruitment/applications/detail');
assert.deepEqual(Object.keys(talent.sections),['resume','notes']);assert(!docs.has('recruitment/talent/detail/test'));
assert(!Object.keys(talent.sections.resume.returns).some(key=>key.startsWith('application.')));assert(!talent.sections.resume.description.includes('change_stage'));
assert(application.sections.test&&application.params.section);assert.equal(typeof docs.get('recruitment/talent/list').returns['items[].education[].school'],'string');
assert(!Object.hasOwn(application.sections.test.returns,'items[].applicationId'));assert(!Object.hasOwn(application.sections.test.returns,'items[].kind'));
console.log(`Audited ${docs.size} business pages: page-owned sections, actionable choice instructions, field meanings without output types.`);
