#!/usr/bin/env python3
"""One-time Semantics content migration after SQLx 0034; never rewrites user bytes.

Run against a restored rehearsal first. The application migration owns accounts,
foreign keys, row policies and schemas. This tool owns the cross-database content
handoff. New IDs/paths never require runtime name lookup; legacy paths remain
migration-managed aliases on each complete authoritative definition.
"""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import yaml


def sql(database, statement, role=None):
    argv=['psql','--dbname',database,'-XAtq','-v','ON_ERROR_STOP=1']
    if role:argv=['runuser','-u',role,'--',*argv]
    result=subprocess.run(argv,input=statement,text=True,capture_output=True)
    if result.returncode:raise ValueError(result.stderr[-1600:])
    return result.stdout.strip()


def literal(value):return "'"+str(value).replace("'","''")+"'"


def rewrite(value, mapping):
    if isinstance(value,dict):return {key:rewrite(item,mapping) for key,item in value.items()}
    if isinstance(value,list):return [rewrite(item,mapping) for item in value]
    if isinstance(value,str):
        if value in mapping:return mapping[value]
        for old,new in mapping.items():
            value=value.replace('users/'+old+'/','users/'+new+'/')
            if value=='u_'+old.replace('-',''):value='u_'+new
    return value


def plan(args):
    mapping=dict(json.loads(sql(args.ats_database,"SELECT coalesce(jsonb_object_agg(old_id,user_id),'{}') FROM auth_user_id_history",args.role)).items())
    rows=json.loads(sql(args.semantics_database,"SELECT coalesce(json_agg(json_build_object('path',asset_path,'source',source,'issuer',owner_issuer,'owner',owner_subject) ORDER BY asset_path),'[]') FROM asset_definitions WHERE origin='runtime'",args.role))
    digest=hashlib.sha256(json.dumps(rows,sort_keys=True).encode()).hexdigest()
    existing={row['path'] for row in rows};changes=[]
    for row in rows:
        if row['issuer']!=args.issuer or row['owner'] not in mapping:continue
        old=row['owner'];new=mapping[old]
        if not row['path'].startswith('users/'+old+'/'):raise ValueError('A runtime asset is outside its stored owner namespace')
        new_path=row['path'].replace('users/'+old+'/','users/'+new+'/',1)
        if new_path in existing:raise ValueError('The destination semantic asset already exists')
        original=yaml.safe_load(row['source']);document=rewrite({k:v for k,v in original.items() if k!='legacy_paths'},mapping)
        document['legacy_paths']=list(dict.fromkeys([*original.get('legacy_paths',[]),row['path']]))
        if document['type']=='table':
            stored=json.loads(sql(args.ats_database,"SELECT coalesce(json_agg(json_build_object('schema',physical_schema,'table',physical_table)),'[]') FROM user_tables WHERE owner_id="+literal(new)+' AND asset_path='+literal(new_path)+' AND NOT importing',args.role))
            if len(stored)!=1:raise ValueError('Personal table ownership cannot be verified')
            document['invocation']['schema']=stored[0]['schema'];document['invocation']['table']=stored[0]['table']
        changes.append({'oldPath':row['path'],'oldSource':row['source'],'path':new_path,'owner':new,'source':json.dumps(document,ensure_ascii=False)})
    return {'schemaVersion':1,'issuer':args.issuer,'sourceSha256':digest,'changes':changes}


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('command',choices=['plan','apply']);p.add_argument('--ats-database',required=True);p.add_argument('--semantics-database',required=True);p.add_argument('--issuer',required=True);p.add_argument('--role');p.add_argument('--plan',required=True);a=p.parse_args()
    current=plan(a);file=Path(a.plan)
    if a.command=='plan':
        if file.exists():raise ValueError('Choose a new private plan file')
        file.write_text(json.dumps(current,indent=2)+'\n');file.chmod(0o600)
        print(json.dumps({'changedAssets':len(current['changes']),'plan':str(file)}));return
    expected=json.loads(file.read_text())
    if current!=expected:raise ValueError('Identity migration input changed; produce and inspect a new plan')
    commands=['BEGIN;','SELECT pg_advisory_xact_lock(8439217);']
    for change in current['changes']:
        old=literal(change['oldPath'])
        for table in ['documents','invocation_bindings','assets']:
            commands.append('DELETE FROM '+table+' WHERE asset_path='+old+';')
        commands.append('WITH changed AS (UPDATE asset_definitions SET asset_path='+literal(change['path'])+',owner_subject='+literal(change['owner'])+',source='+literal(change['source'])+',updated_at=now() WHERE origin=\'runtime\' AND owner_issuer='+literal(a.issuer)+' AND asset_path='+old+' AND source='+literal(change['oldSource'])+' RETURNING 1) SELECT 1/count(*) FROM changed;')
    commands.append('COMMIT;');sql(a.semantics_database,'\n'.join(commands),a.role)
    print(json.dumps({'migratedAssets':len(current['changes']),'sourceBytesPreserved':True}))


if __name__=='__main__':
    try:main()
    except (ValueError,KeyError,TypeError) as error:print(str(error),file=sys.stderr);raise SystemExit(1)
