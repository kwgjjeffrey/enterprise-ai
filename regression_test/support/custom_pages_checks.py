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
print(json.dumps({'publishedNames':published,'ownerOnly':True,'otherAccountHasOwnBuilds':True}))
