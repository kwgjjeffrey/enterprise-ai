import {test} from 'node:test';
import assert from 'node:assert/strict';
import {groupToolMessages,imageInput,assertImageFile,IMAGE_BYTES} from '../src/features/chat/message-content';
import {promptText} from '../src/features/chat/prompt-document';

test('adjacent live and historical tool items share one disclosure without mutating source',()=>{
 const source=[{id:'answer',role:'assistant',content:[{type:'text',text:'Checking.'}]},...['a','b','c'].map(id=>({id,role:'assistant',content:[{type:'tool-call',toolCallId:id,result:id==='b'?'failed':undefined}]})),{id:'final',role:'assistant',content:[{type:'text',text:'Done.'}]}];
 const grouped=groupToolMessages(source);assert.equal(grouped.length,3);assert.equal(grouped[1].content.length,3);assert.equal(source[1].content.length,1);
 const update=source.map(message=>message.id==='c'?{...message,content:[{type:'tool-call',toolCallId:'c',result:'actual result'}]}:message);
 assert.equal(groupToolMessages(update)[1].content.at(-1)?.result,'actual result');assert.equal(groupToolMessages(update)[1].id,'a');
});
test('user turns, commentary and generated media remain visible outside tool runs',()=>{
 const source=[{id:'a',role:'assistant',content:[{type:'tool-call'}]},{id:'media',role:'assistant',content:[{type:'image'}]},{id:'b',role:'assistant',content:[{type:'tool-call'}]},{id:'user',role:'user',content:[{type:'text'}]},{id:'c',role:'assistant',content:[{type:'tool-call'}]}];
 assert.deepEqual(groupToolMessages(source),source);
});
test('prepared attachments become image parts, including image-only sends',()=>{
 const url='data:image/png;base64,iVBORw0KGgo=';
 assert.deepEqual(imageInput({content:[],attachments:[{content:[{type:'image',image:url,filename:'clipboard.png'}]}]}),[{url,name:'clipboard.png'}]);
 assert.throws(()=>imageInput({content:[{type:'image',image:'file:///etc/passwd'}]}),/prepared/);
 assert.throws(()=>imageInput({content:Array.from({length:5},()=>({type:'image',image:url}))}),/4 images/);
 assert.throws(()=>assertImageFile({type:'image/png',size:IMAGE_BYTES+1}),/8 MB/);
 assert.throws(()=>assertImageFile({type:'image/svg+xml',size:20}),/PNG/);
});
test('semantic capsules serialize the exact catalog identity once and retain surrounding text',()=>{
 const document={type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'Use '},{type:'promptField',attrs:{kind:'semantic',label:'Funnel events',value:'recruitment/tables/application_funnel_events'}},{type:'text',text:' to count events.'}]}]};
 assert.equal(promptText(document),'Use [Funnel events](sem://assets/recruitment/tables/application_funnel_events) to count events.');
});
