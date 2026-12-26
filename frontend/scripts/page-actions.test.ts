import {assetObject,objectDocument} from "../src/features/chat/semantic-objects";
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pageAssetAt,pageAgentPrompt} from '../src/features/pages/agent-prompts';
import {promptText} from '../src/features/chat/prompt-document';
test('page handoff addresses the actual public page and selected record',()=>{
 assert.equal(pageAssetAt('/mf/users/person/pages/funnel','?range=90d'),'users/person/pages/funnel');
 assert.equal(pageAssetAt('/talent/123',''),'recruitment/talent/detail');
 assert.equal(pageAssetAt('/applications/456/talent/123','?tab=test&editor=test'),'recruitment/applications/detail/forms/record_test');
 assert.equal(pageAssetAt('/applications/456/talent/123',''),'recruitment/applications/detail');
 assert.equal(pageAssetAt('/unknown',''),undefined);
});
test('page references are neutral inline mentions',()=>{
 const doc=objectDocument(assetObject({asset_path:"recruitment/talent/detail",type:"page",display_name:"Candidate"}));
 assert.equal(promptText(doc),"[Candidate](sem://assets/recruitment/talent/detail)");
});
test('derivation retrieves source and preserves the original identity',()=>{
 const body=promptText(pageAgentPrompt('build','users/person/pages/funnel','https://ats.example/mf/users/person/pages/funnel'));
 assert.match(body,/build_page.py.* fork "users\/person\/pages\/funnel"/);
 assert.match(body,/Keep the original page unchanged/);assert.match(body,/builder\/page\/SKILL.md/);
});
