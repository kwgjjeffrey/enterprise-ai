import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageReplayRequest } from '../src/features/chat/page-replay';
test('page cards resolve their registered identity and restore defaults without another delta', () => {
 const request = pageReplayRequest({ asset_path: 'recruitment/talent/list', params: { q: 'Alice' } }, 'https://example.test');
 assert.deepEqual(request.params, { q: 'Alice', availability: null, location: '', minExperience: null, page: 1 });
 assert.equal(request.target.route, '/recruitment/talent');
 assert.equal(request.method, 'apply_params');
 assert.throws(() => pageReplayRequest({asset_path:'https://other.test/page',params:{}},'https://example.test'), /no longer available/);
});
test('form cards open the declared form with submission explicitly disabled', () => {
 const request = pageReplayRequest({ asset_path: 'recruitment/applications/detail/forms/record_test', params: { id: 'person', applicationId: 'application', action: 'save', submit: true } }, 'https://example.test');
 assert.equal(request.params.action, 'record_test');
 assert.equal(request.params.submit, false);
 assert.equal(request.params.id, 'person');
 assert.equal(request.view, 'test');
});
test('portable page cards stay on the same origin and cannot replay an action', () => {
 const request = pageReplayRequest({asset_path:'users/owner/pages/report',params:{q:'A',action:'save',submit:true}},'https://example.test');
 assert.deepEqual(request.params,{q:'A'});
 assert.equal(request.target.handler,'mf-page');
 assert.equal(request.target.origin,'https://example.test');
});
