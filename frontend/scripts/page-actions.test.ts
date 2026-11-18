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
test('handoff projects capsule values and user instructions without UI hints',()=>{
 const doc=pageAgentPrompt('operate','recruitment/talent/detail','https://ats.example/talent/123');
 const nodes=doc.content!.flatMap(p=>p.content??[]);
 const field=nodes.find(n=>n.attrs?.id==='instruction')!;field.attrs!.value='Show open applications';
 const body=promptText(doc);
 assert.match(body,/recruitment\/talent\/detail/);assert.match(body,/https:\/\/ats.example\/talent\/123/);
 assert.match(body,/invoke_a_page.py/);assert.match(body,/--show full/);assert.match(body,/Show open applications/);
 assert.ok(!body.includes('Describe what you want'));
 assert.equal(nodes.find(n=>n.attrs?.id==='asset')?.attrs?.kind,'reference');
});
test('derivation retrieves source and preserves the original identity',()=>{
 const body=promptText(pageAgentPrompt('build','users/person/pages/funnel','https://ats.example/mf/users/person/pages/funnel'));
 assert.match(body,/build_page.py.* fork "users\/person\/pages\/funnel"/);
 assert.match(body,/Keep the original page unchanged/);assert.match(body,/builder\/page\/SKILL.md/);
});
