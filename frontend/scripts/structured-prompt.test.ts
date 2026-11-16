import test from 'node:test';
import assert from 'node:assert/strict';
import { promptText } from '../src/features/chat/prompt-document';
import { createAssetPrompt, updateTablePrompt } from '../src/features/semantics/prompts';

test('Agent text contains actual placeholder values, never UI hints',()=>{
 const doc=createAssetPrompt('table');
 for(const paragraph of doc.content??[])for(const node of paragraph.content??[])if(node.type==='promptField')node.attrs!.value=({name:'orders',purpose:'Synthetic records',structure:'recruitment/tables/jobs',source:'/tmp/source data.csv'} as Record<string,string>)[node.attrs!.id];
 const sent=promptText(doc);
 assert.match(sent,/Create a private table named orders/);assert.match(sent,/recruitment\/tables\/jobs/);assert.match(sent,/Import data from \/tmp\/source data.csv/);
 assert.match(sent,/builder\/table\/SKILL.md/);assert.match(sent,/import_table.py" upload/);assert.doesNotMatch(sent,/Choose a local|Table name, e.g./);
});
test('Deleting the optional file/schema paragraphs leaves a usable empty-table request',()=>{
 const doc=createAssetPrompt('table');doc.content=doc.content?.filter(p=>!p.content?.some(n=>['source','structure'].includes(n.attrs?.id)));
 assert.doesNotMatch(promptText(doc),/Import data from|Use the structure of|Choose a local/);
});
test('Page and wiki have separate module paths, update identifies the existing table',()=>{
 assert.match(promptText(createAssetPrompt('page')),/builder\/page\/SKILL.md/);
 assert.match(promptText(createAssetPrompt('wiki')),/builder\/wiki\/SKILL.md/);
 assert.match(promptText(createAssetPrompt('wiki')),/do not invent or publish an index/);
 assert.match(promptText(updateTablePrompt('users/owner/tables/orders')),/Update data in table "users\/owner\/tables\/orders"/);
});
