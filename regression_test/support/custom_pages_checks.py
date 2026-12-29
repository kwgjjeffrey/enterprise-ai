"""Read the same catalog API with two real isolated fixture identities."""
import argparse, json
from pathlib import Path
import fixture as f

p=argparse.ArgumentParser()
for name in ['database-url','api-origin','fixture-directory']:p.add_argument('--'+name,required=True)
a=p.parse_args();f.DB=a.database_url;f.ORIGIN=a.api_origin;f.PRIVATE=Path(a.fixture_directory);f.BINDINGS=f.PRIVATE/'bindings.json'
owner=f.request('/api/pages/builds')['builds']
other=f.request('/api/pages/builds',role='unrelated')['builds']
owner_id=f.bindings()['people']['owner']['id']
published=sorted({b['name'] for b in owner if b['ready']})
assert published, 'Prepare a published user page before this case'
for b in owner:
    assert f.sql('SELECT owner_id FROM user_page_builds WHERE id='+f.literal(b['id']))==owner_id
assert not {b['id'] for b in owner}&{b['id'] for b in other}
catalog = f.request('/api/agent-apps')
unrelated = f.request('/api/agent-apps', role='unrelated')
entries = catalog['apps']
assert catalog['userId'] == owner_id and unrelated['userId'] != owner_id
assert all('manifest' not in e and 'instruction' not in e and 'preview' not in e for e in entries)
owned_paths = {e['assetPath'] for e in entries if e['assetPath']}
assert not owned_paths.intersection(e['assetPath'] for e in unrelated['apps'] if e['assetPath'])
assert all(path.startswith('users/' + owner_id + '/pages/') for path in owned_paths)
assert len(owned_paths) == sum(bool(e['assetPath']) for e in entries)
page = next(e for e in entries if e['owned'] and e['assetPath'])
assert page['name'] in published
print(json.dumps({'count': min(len(entries), 40), 'page': page, 'ownerOnly': True}))
