#!/usr/bin/env python3
"""Generate/check table assets and publish selected official assets without building services."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import subprocess
import sys
import tarfile
import tempfile
import time
from urllib.parse import parse_qsl, unquote, urlsplit

try:
    import yaml
except ImportError:
    raise SystemExit('Install deploy/aliyun/requirements-semantics.txt with this Python interpreter.')

ROOT = Path(__file__).resolve().parents[2]
IDENTIFIER = re.compile(r'^[a-z_][a-z0-9_]*$')
ASSET = re.compile(r'^recruitment/tables/[a-z_][a-z0-9_]*$')
OFFICIAL_ASSET = re.compile(r'^recruitment/(?:[a-z][a-z0-9_-]*/)*[a-z][a-z0-9_-]*$')


def run(args, *, data=None, env=None):
    result = subprocess.run(args, input=data, text=True, capture_output=True, env=env)
    if result.returncode:
        # Do not echo command arguments: a local PostgreSQL connection may be private.
        raise ValueError(result.stderr.strip() or result.stdout.strip() or 'Command failed')
    return result.stdout.strip()


def ssh(host, script, *args):
    if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.@-]*', host):
        raise ValueError('Use a configured SSH host or user@host')
    command = 'bash -s -- ' + shlex.join(list(args))
    return run(['ssh', '-o', 'BatchMode=yes', host, command], data=script)


def identifier(value):
    if not IDENTIFIER.fullmatch(value):
        raise ValueError('Use a lowercase SQL identifier: ' + value)
    return value


def inspect_relation(args, schema, table):
    schema, table = identifier(schema), identifier(table)
    sql = f"""BEGIN READ ONLY;
SET LOCAL statement_timeout='5s';
SELECT json_build_object('kind',c.relkind,'options',COALESCE(c.reloptions,ARRAY[]::text[]),
 'reader_grant',CASE WHEN EXISTS(SELECT 1 FROM pg_roles WHERE rolname='ats_sql_reader')
 THEN has_table_privilege('ats_sql_reader',c.oid,'SELECT') ELSE false END,
 'columns',(SELECT json_agg(json_build_object('name',a.attname,
 'type',format_type(a.atttypid,a.atttypmod),'nullable',NOT a.attnotnull,
 'description',col_description(a.attrelid,a.attnum)) ORDER BY a.attnum)
 FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped))
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='{schema}' AND c.relname='{table}';
ROLLBACK;"""
    if args.host:
        database = identifier(args.database)
        result = ssh(args.host, 'exec runuser -u postgres -- psql -XAtq -v ON_ERROR_STOP=1 --dbname "$1" <<\'SQL\'\n' + sql + '\nSQL\n', database)
    else:
        env = dict(os.environ)
        if args.database_url_env:
            if not env.get(args.database_url_env):
                raise ValueError('Missing database environment variable: ' + args.database_url_env)
            connection = urlsplit(env[args.database_url_env])
            if connection.scheme not in ('postgres', 'postgresql') or not connection.path.strip('/'):
                raise ValueError('Expected a PostgreSQL URL in the selected environment variable')
            env['PGDATABASE'] = unquote(connection.path.lstrip('/'))
            for name, value in [('PGHOST', connection.hostname), ('PGPORT', connection.port),
                                ('PGUSER', connection.username), ('PGPASSWORD', connection.password)]:
                if value is not None:
                    env[name] = unquote(str(value))
            options = {'host': 'PGHOST', 'port': 'PGPORT', 'sslmode': 'PGSSLMODE',
                       'sslrootcert': 'PGSSLROOTCERT', 'sslcert': 'PGSSLCERT', 'sslkey': 'PGSSLKEY',
                       'connect_timeout': 'PGCONNECT_TIMEOUT', 'application_name': 'PGAPPNAME'}
            for name, value in parse_qsl(connection.query):
                if name not in options:
                    raise ValueError('Unsupported PostgreSQL URL option: ' + name)
                env[options[name]] = value
        else:
            env['PGDATABASE'] = args.database
        result = run(['psql', '-XAtq', '-v', 'ON_ERROR_STOP=1'], data=sql, env=env)
    if not result:
        raise ValueError(f'Missing relation {schema}.{table}; provision its access view before publication.')
    return json.loads(result)


def read_definition(file):
    doc = yaml.safe_load(Path(file).read_text())
    if not isinstance(doc, dict) or doc.get('type') != 'table':
        raise ValueError('Expected a complete table asset: ' + str(file))
    return doc


def generate(args):
    if not ASSET.fullmatch(args.asset):
        raise ValueError('Expected recruitment/tables/<name>')
    relation = inspect_relation(args, args.schema, args.table)
    doc = read_definition(args.existing) if args.existing else {}
    if args.description:
        doc['description'] = args.description
    old = {c['name']: c for c in doc.get('columns', [])}
    columns = []
    for field in relation['columns']:
        column = {'name': field['name'], 'type': field['type'], 'nullable': field['nullable'],
                  'description': old.get(field['name'], {}).get('description') or field['description'] or 'TODO: explain ' + field['name']}
        columns.append(column)
    doc = {'type': 'table', 'description': doc.get('description') or 'TODO: explain this table',
           'columns': columns, **{k: v for k, v in doc.items() if k not in ('type', 'description', 'columns', 'invocation')}}
    doc['invocation'] = {'kind': 'sql', 'target': 'recruitment', 'source': 'recruitment',
                         'endpoint': '/api/sql/query', 'schema': 'ats_visible', 'table': identifier(args.query_table or args.table)}
    source = yaml.safe_dump(doc, sort_keys=False, allow_unicode=True, width=100)
    if args.output:
        output = Path(args.output)
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_text(source)
    else:
        print(source, end='')
    return {'asset': args.asset, 'columns': len(columns), 'output': args.output}


def normalized_type(value):
    return {'int8': 'bigint', 'int4': 'integer', 'int2': 'smallint', 'timestamptz': 'timestamp with time zone',
            'bool': 'boolean'}.get(value, value)


def check(args, file):
    doc = read_definition(file)
    descriptions = [doc.get('description')] + [c.get('description') for c in doc.get('columns', [])]
    if not doc.get('columns') or any(not isinstance(d, str) or not d.strip() or 'TODO:' in d for d in descriptions):
        raise ValueError('Complete the table and column business descriptions before publishing: ' + str(file))
    invocation = doc.get('invocation', {})
    if any(invocation.get(k) != v for k, v in {'kind': 'sql', 'target': 'recruitment', 'source': 'recruitment',
           'endpoint': '/api/sql/query', 'schema': 'ats_visible'}.items()):
        raise ValueError('Official workflow tables must use the existing authenticated SQL API and ats_visible views.')
    relation = inspect_relation(args, 'ats_visible', invocation.get('table', ''))
    if relation['kind'] != 'v' or 'security_barrier=true' not in relation['options'] or not relation['reader_grant']:
        raise ValueError('Missing protected view or ats_sql_reader grant; resolve the access projection before publication.')
    actual = {c['name']: c for c in relation['columns']}
    names = [c['name'] for c in doc['columns']]
    if len(names) != len(set(names)):
        raise ValueError('Duplicate semantic columns')
    for col in doc['columns']:
        if col['name'] not in actual or normalized_type(col['type']) != normalized_type(actual[col['name']]['type']):
            raise ValueError('Database schema drift for ' + col['name'])
    return {'file': str(file), 'columns': names, 'protectedView': True, 'readerGrant': True,
            'undeclaredColumns': sorted(set(actual) - set(names))}


def selected_sources(args):
    root = Path(args.repo).resolve()
    revision = run(['git', '-C', str(root), 'rev-parse', 'HEAD'])
    sources = {}
    for asset in args.asset:
        if not OFFICIAL_ASSET.fullmatch(asset):
            raise ValueError('Expected a canonical recruitment/<asset> path')
        relative = 'semantic-assets/' + asset + '.yaml'
        file = root / relative
        committed = run(['git', '-C', str(root), 'show', revision + ':' + relative])
        source = file.read_text()
        if source.rstrip('\n') != committed:
            raise ValueError('Commit the selected asset before publication: ' + relative)
        doc = yaml.safe_load(source)
        if not isinstance(doc, dict) or doc.get('type') not in ('table', 'page', 'function'):
            raise ValueError('Only complete official table/page/function assets may be published: ' + relative)
        if doc['type'] == 'table':
            check(args, file)
        else:
            invocation = doc.get('invocation', {})
            expected_kind = 'page' if doc['type'] == 'page' else 'http'
            if (invocation.get('target') != 'recruitment' or invocation.get('kind') != expected_kind
                    or not isinstance(doc.get('description'), str) or not doc['description'].strip()
                    or 'TODO:' in doc['description']):
                raise ValueError('Complete the official asset and authenticated invocation before publication: ' + relative)
            # Structural validation of all selected and preserved definitions is
            # performed by the unchanged Semantics binary before activation.
        sources[asset + '.yaml'] = source
    return revision, sources


def plan(args):
    revision, sources = selected_sources(args)
    state = json.loads(ssh(args.host, r'''set -eu
current=$(readlink -f /opt/semantics/current)
python3 - "$current" "$@" <<'PY'
import hashlib,json,pathlib,subprocess,sys
root=pathlib.Path(sys.argv[1]); files={}
for relative in sys.argv[2:]:
 file=root/'assets'/relative
 files[relative]=hashlib.sha256(file.read_bytes()).hexdigest() if file.is_file() else None
print(json.dumps({'current':str(root),'files':files,'standalone':subprocess.run(['systemctl','is-active','--quiet','semantics.service']).returncode==0}))
PY
''', *sources))
    changed = [name for name, source in sources.items() if hashlib.sha256(source.encode()).hexdigest() != state['files'][name]]
    return {'route': 'metadata-only', 'sourceCommit': revision, 'expectedCurrent': state['current'],
            'files': {name: hashlib.sha256(source.encode()).hexdigest() for name, source in sources.items()},
            'changed': changed, 'build': [], 'restart': ['semantics.service'] if changed and state['standalone'] else [], 'noOp': not changed}


PUBLISH = r'''set -eu
expected=$1; revision=$2; digest=$3; archive=$4; activator=$5; manifest=$6
[ "$(readlink -f /opt/semantics/current)" = "$expected" ] || { echo 'Semantics release changed; plan again' >&2; exit 1; }
release=metadata-$revision-$digest
candidate=/opt/semantics/releases/$release
[ ! -e "$candidate" ] || { echo 'Candidate already exists; inspect the prior attempt' >&2; exit 1; }
receipt=$(mktemp /tmp/semantics-receipt.XXXXXXXX)
trap 'rm -f "$receipt"' EXIT
python3 - "$receipt" <<'PY'
import hashlib,json,pathlib,subprocess,sys
app=pathlib.Path('/opt/recruitment/current').resolve(); sem=pathlib.Path('/opt/semantics/current').resolve()
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
json.dump({'appRelease':str(app),'appPid':subprocess.check_output(['systemctl','show','recruitment.service','-p','MainPID','--value']).decode().strip(),
 'appBinary':sha(app/'ats-server'),'appWeb':sha(app/'web/index.html'),'runner':sha(app/'page-runner/index.html'),
 'semBinary':sha(sem/'semantics-service'),'semWeb':sha(sem/'web/index.html')},open(sys.argv[1],'w'))
PY
mkdir "$candidate"
cp -a "$expected/." "$candidate/"
tar -xf "$archive" -C "$candidate/assets"
printf '%s\n' "$revision" > "$candidate/metadata-source-commit.txt"
python3 - "$candidate" "$manifest" <<'PY'
import hashlib,json,pathlib,sys
root=pathlib.Path(sys.argv[1]); file=root/'validate.json'; config=json.loads(file.read_text());config['asset_dir']=str(root/'assets');file.write_text(json.dumps(config))
for relative,expected in json.load(open(sys.argv[2])).items():
 assert hashlib.sha256((root/'assets'/relative).read_bytes()).hexdigest()==expected,'Uploaded source checksum mismatch'
PY
SEMANTICS_CONFIG="$candidate/validate.json" "$candidate/semantics-service" --validate >&2
mkdir -p /opt/semantics/backups
umask 077
if grep -q '^ATS_EMBEDDED_SEMANTICS_CONFIG=' /etc/recruitment/ats.env && ! systemctl is-active --quiet semantics.service; then
  runuser -u postgres -- pg_dump -Fc --schema=semantics recruitment > "/opt/semantics/backups/$release.dump"
else
  runuser -u postgres -- pg_dump -Fc semantics > "/opt/semantics/backups/$release.dump"
fi
sh "$activator" "$release" "$expected" >&2
python3 - "$receipt" "$candidate" "$manifest" <<'PY'
import hashlib,json,pathlib,subprocess,sys
before=json.load(open(sys.argv[1])); app=pathlib.Path('/opt/recruitment/current').resolve(); sem=pathlib.Path(sys.argv[2])
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
after={'appRelease':str(app),'appPid':subprocess.check_output(['systemctl','show','recruitment.service','-p','MainPID','--value']).decode().strip(),
 'appBinary':sha(app/'ats-server'),'appWeb':sha(app/'web/index.html'),'runner':sha(app/'page-runner/index.html'),
 'semBinary':sha(sem/'semantics-service'),'semWeb':sha(sem/'web/index.html')}
assert before==after,'An unrelated runtime or frontend changed during metadata publication'
print(json.dumps({'published':True,'release':str(sem),'unchanged':after,'files':json.load(open(sys.argv[3])),'build':[],'restarted':['semantics.service'] if subprocess.run(['systemctl','is-active','--quiet','semantics.service']).returncode==0 else []}))
PY
'''


def publish(args):
    expected = json.loads(Path(args.plan).read_text())
    expected.pop('elapsedSeconds', None)
    current = plan(args)
    if current != expected:
        raise ValueError('Sources or deployment changed after planning; create a fresh plan.')
    if current['noOp']:
        return {**current, 'published': False, 'reason': 'Selected asset bytes are already active'}
    revision, sources = selected_sources(args)
    if revision != current['sourceCommit']:
        raise ValueError('Source revision changed during publication; plan again.')
    digest = hashlib.sha256(json.dumps(current['files'], sort_keys=True).encode()).hexdigest()[:12]
    with tempfile.TemporaryDirectory(prefix='ats-semantic-assets-') as directory:
        directory = Path(directory)
        archive = directory / 'assets.tar'
        with tarfile.open(archive, 'w') as tar:
            for name, source in sources.items():
                file = directory / name
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_text(source)
                tar.add(file, arcname=name)
        activator = directory / 'activate-semantics.sh'
        activator.write_text(run(['git', '-C', str(args.repo), 'show', revision + ':deploy/aliyun/activate-semantics.sh']) + '\n')
        manifest = directory / 'files.json'
        manifest.write_text(json.dumps(current['files']))
        stage = ssh(args.host, 'mktemp -d /tmp/ats-semantic-publish.XXXXXXXX\n')
        if not re.fullmatch(r'/tmp/ats-semantic-publish\.[A-Za-z0-9]+', stage):
            raise ValueError('Invalid remote staging directory')
        try:
            run(['scp', str(archive), str(activator), str(manifest), args.host + ':' + stage + '/'])
            return json.loads(ssh(args.host, PUBLISH, current['expectedCurrent'], revision, digest, stage + '/assets.tar', stage + '/activate-semantics.sh', stage + '/files.json'))
        finally:
            ssh(args.host, 'rm -rf -- "$1"\n', stage)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='command', required=True)
    for command in ('generate', 'check', 'plan', 'publish'):
        p = sub.add_parser(command)
        p.add_argument('--host', help='SSH host; local PostgreSQL when omitted')
        p.add_argument('--database', default='recruitment')
        p.add_argument('--database-url-env', help='Local database URL environment variable; never printed')
        if command == 'generate':
            p.add_argument('--asset', required=True)
            p.add_argument('--schema', default='public')
            p.add_argument('--table', required=True)
            p.add_argument('--query-table')
            p.add_argument('--description')
            p.add_argument('--existing', help='Preserve reviewed descriptions and keywords')
            p.add_argument('--output')
        elif command == 'check':
            p.add_argument('file')
        else:
            p.add_argument('--repo', default=str(ROOT))
            p.add_argument('--asset', action='append', required=True)
            if command == 'plan':
                p.add_argument('--output')
            else:
                p.add_argument('--plan', required=True)
    args = parser.parse_args()
    if args.command in ('plan', 'publish') and not args.host:
        parser.error('plan/publish require an explicit --host')
    started = time.monotonic()
    try:
        if args.command == 'generate':
            result = generate(args)
            if not args.output:
                return 0
        elif args.command == 'check':
            result = check(args, args.file)
        elif args.command == 'plan':
            result = plan(args)
            if args.output:
                Path(args.output).write_text(json.dumps(result, indent=2) + '\n')
        else:
            result = publish(args)
        print(json.dumps({**result, 'elapsedSeconds': round(time.monotonic() - started, 3)}, ensure_ascii=False))
        return 0
    except (ValueError, KeyError, OSError, yaml.YAMLError) as error:
        print(json.dumps({'ok': False, 'error': str(error)}, ensure_ascii=False), file=sys.stderr)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
