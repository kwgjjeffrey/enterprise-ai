import React from 'react'
import {strict as assert}from'node:assert'
import{test}from'node:test'
import{renderToStaticMarkup}from'react-dom/server'
import{Preview}from'../src/Preview'
test('page index links to separate view files without inlining their contracts',()=>{
 const html=renderToStaticMarkup(<Preview document={{type:'page',schema_version:3,views:[{view:'resume',asset:'recruitment/talent/detail/resume'}],invocation:{kind:'page',route:'/talent/:id'}}}/>);
 assert(html.includes('Page views'));assert(html.includes('asset=recruitment%2Ftalent%2Fdetail%2Fresume'));assert(!html.includes('Calling convention'));assert(!html.includes('Runtime binding'));
});
test('view exposes parameters, reads and actions without redundant names or output required flags',()=>{
 const html=renderToStaticMarkup(<Preview document={{type:'page',schema_version:3,page:'recruitment/talent/detail',view:'test',params:{id:{type:'string',description:'Candidate to open.'}},requires:['id'],returns:{items:{type:'array',description:'Visible test records.'}},actions:{record_test:{description:'Record a test.',params:{score:{type:'integer',description:'Score.'}},returns:{id:{type:'string',description:'Saved record.'}}}},invocation:{kind:'page',route:'/talent/:id'}}}/>);
 for(const text of ['Parameters','Reads','Actions','record_test','Invocation'])assert(html.includes(text));assert(!html.includes('Calling convention'));assert(!html.includes('Runtime binding'));
});
