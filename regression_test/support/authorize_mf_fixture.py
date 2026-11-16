#!/usr/bin/env python3
"""Complete PKCE using the isolated fixture's real browser session; never production."""
import json,os,sys,urllib.request,urllib.parse
from pathlib import Path
q={k:v[0] for k,v in urllib.parse.parse_qs(urllib.parse.urlparse(sys.argv[1]).query).items()}
home=Path(os.environ.get('ATS_REGRESSION_HOME','/tmp/ats-mf-regression'))
data=json.loads((home/'bindings.json').read_text());origin=data['origin']
assert urllib.parse.urlsplit(origin).hostname=='127.0.0.1'
payload={'challenge':q['challenge'],'redirectUri':q['redirect_uri'],'state':q['state']}
req=urllib.request.Request(origin+'/api/auth/agent/authorize',data=json.dumps(payload).encode(),headers={'Content-Type':'application/json','Origin':origin,'Cookie':'ats-session='+data['people']['owner']['session']})
with urllib.request.urlopen(req) as response:redirect=json.load(response)['redirectUrl']
with urllib.request.urlopen(redirect) as response:assert response.status==200
