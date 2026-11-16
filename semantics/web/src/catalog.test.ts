import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ancestors, filterAssets, resourceTree } from './catalog'
test('files and directories with the same stem remain distinct, directories sort first', () => {
  const assets = [{ asset_path: 'app/jobs', type: 'page' }, { asset_path: 'app/jobs/create', type: 'function' }]
  const tree = resourceTree(assets)
  assert.deepEqual(tree[0].children?.map(n => n.key), ['dir:app/jobs', 'app/jobs'])
  assert.equal(tree[0].children?.[0].children?.[0].title, 'create.yaml')
  assert.deepEqual(ancestors('app/jobs/create'), ['dir:app', 'dir:app/jobs'])
})
test('search matches all terms across metadata, handles whitespace and empty catalogs', () => {
  const assets = [{ asset_path: 'app/a', type: 'page', display_name: 'Talent', description: 'Candidate list' }]
  assert.equal(filterAssets(assets, ' TALENT page ').length, 1)
  assert.equal(filterAssets(assets, 'Talent function').length, 0)
  assert.deepEqual(filterAssets([], ''), [])
  assert.equal(filterAssets(assets, '  ').length, 1)
})
