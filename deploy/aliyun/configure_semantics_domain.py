"""Idempotently route the independent Semantics hostname through the existing tunnel."""
import argparse
import json
import os
import urllib.parse
import urllib.request


def api(path, method='GET', body=None):
    request=urllib.request.Request('https://api.cloudflare.com/client/v4'+path,
        data=None if body is None else json.dumps(body).encode(),method=method,
        headers={'Authorization':'Bearer '+os.environ['CLOUDFLARE_API_TOKEN'],'Content-Type':'application/json'})
    with urllib.request.urlopen(request,timeout=25) as response:
        result=json.load(response)
    if not result.get('success'):
        raise RuntimeError(str(result.get('errors')))
    return result['result']


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--hostname',required=True);p.add_argument('--service',required=True)
    p.add_argument('--account-id',required=True);p.add_argument('--zone-id',required=True);p.add_argument('--tunnel-id',required=True)
    args=p.parse_args()
    path=f'/accounts/{args.account_id}/cfd_tunnel/{args.tunnel_id}/configurations'
    original=api(path);config=original['config'];ingress=config['ingress']
    route=next((r for r in ingress if r.get('hostname')==args.hostname),None)
    if route:
        if route.get('service')!=args.service:
            raise RuntimeError('The hostname already routes to another service. Inspect the existing route before changing it.')
    else:
        ingress.insert(max(0,len(ingress)-1),{'hostname':args.hostname,'service':args.service})
        api(path,'PUT',{'config':config})
    record_path=f'/zones/{args.zone_id}/dns_records'
    existing=api(record_path+'?'+urllib.parse.urlencode({'name':args.hostname,'type':'CNAME'}))
    target=args.tunnel_id+'.cfargotunnel.com'
    if existing:
        if any(r['content']!=target or not r.get('proxied') for r in existing):
            raise RuntimeError('The hostname already has a different DNS target. Inspect it before changing DNS.')
    else:
        api(record_path,'POST',{'type':'CNAME','name':args.hostname,'content':target,'proxied':True,'ttl':1})
    actual=api(path)['config']['ingress']
    assert any(r.get('hostname')==args.hostname and r.get('service')==args.service for r in actual)
    print(json.dumps({'hostname':args.hostname,'service':args.service,'status':'configured'}))

if __name__=='__main__':main()
