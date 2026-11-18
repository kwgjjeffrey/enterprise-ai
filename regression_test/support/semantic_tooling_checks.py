"""Exercise the real schema generator and publication prerequisites in an isolated DB."""
import argparse
import importlib.util
from types import SimpleNamespace
import json
import os
from pathlib import Path
import subprocess
import tempfile
import uuid
import yaml
import fixture as f

parser = argparse.ArgumentParser()
parser.add_argument('--database-url', required=True)
args = parser.parse_args()
f.DB = args.database_url
assert f.DB.rsplit('/', 1)[-1].startswith('ats_domain_')
ROOT = Path(__file__).resolve().parents[2]
TOOL = ROOT / 'deploy/aliyun/semantics.py'
env = {**os.environ, 'ATS_TOOLING_TEST_DB': f.DB}


def cli(*arguments, ok=True):
    result = subprocess.run(['python3', str(TOOL), *arguments,
                             '--database-url-env', 'ATS_TOOLING_TEST_DB'],
                            env=env, capture_output=True, text=True)
    if ok and result.returncode:
        raise AssertionError(result.stderr)
    if not ok:
        f.check('Rejected invalid publication prerequisite', result.returncode, 1)
        return json.loads(result.stderr)['error']
    return json.loads(result.stdout)


probe = 'semantic_tooling_' + uuid.uuid4().hex[:12]
failure = None
try:
    with tempfile.TemporaryDirectory(prefix='ats-semantic-tooling-') as directory:
        output = Path(directory) / 'history.yaml'
        source = ROOT / 'semantic-assets/recruitment/tables/application_stage_changes.yaml'
        generate = ['generate', '--schema', 'public', '--table', 'application_stage_changes',
                    '--asset', 'recruitment/tables/application_stage_changes',
                    '--existing', str(source), '--output', str(output)]
        cli(*generate)
        document = yaml.safe_load(output.read_text())
        original = yaml.safe_load(source.read_text())
        fields = {c['name']: c for c in document['columns']}
        f.check('Database source column order is retained', list(fields),
                ['id', 'application_id', 'from_stage', 'to_stage', 'changed_at'])
        f.check('Native PostgreSQL timestamp type is generated', fields['changed_at']['type'], 'timestamp with time zone')
        f.check('Initial-stage absence remains nullable', fields['from_stage']['nullable'], True)
        f.check('Transition identifiers retain source NOT NULL', fields['id']['nullable'], False)
        f.check('Reviewed business meanings survive regeneration',
                [c['description'] for c in document['columns']], [c['description'] for c in original['columns']])
        f.check('Table meaning survives regeneration', document['description'], original['description'])
        first = output.read_bytes()
        cli(*generate)
        f.check('Repeat generation is byte-identical', output.read_bytes() == first, True)
        f.check('Actual protected view and reader grant pass preflight', cli('check', str(output))['protectedView'], True)

        def rejected(change, text):
            changed = json.loads(json.dumps(document))
            change(changed)
            output.write_text(yaml.safe_dump(changed))
            f.check(text, text in cli('check', str(output), ok=False), True)

        rejected(lambda d: d['columns'][0].update(name='missing_column'), 'Database schema drift')
        rejected(lambda d: d['columns'][0].update(type='text'), 'Database schema drift')
        rejected(lambda d: d.update(description='TODO: explain this table'), 'business descriptions')
        rejected(lambda d: d['invocation'].update(schema='public'), 'ats_visible')
        rejected(lambda d: d['invocation'].update(table=probe), 'Missing relation')

        # Own a real view to verify grant and barrier failures without changing business tables.
        f.sql('CREATE VIEW ats_visible.' + probe + ' WITH (security_barrier=true) AS SELECT id FROM application_stage_changes WHERE false;')
        reduced = json.loads(json.dumps(document))
        reduced['columns'] = [reduced['columns'][0]]
        reduced['invocation']['table'] = probe
        output.write_text(yaml.safe_dump(reduced))
        f.check('An ungranted real view is rejected', 'reader grant' in cli('check', str(output), ok=False), True)
        f.sql('GRANT SELECT ON ats_visible.' + probe + ' TO ats_sql_reader;')
        f.check('Explicitly provisioned view passes', cli('check', str(output))['readerGrant'], True)
        f.sql('ALTER VIEW ats_visible.' + probe + ' SET (security_barrier=false);')
        f.check('A view without a security barrier is rejected', 'protected view' in cli('check', str(output), ok=False), True)

        # Mixed feature publication selects real committed page/API definitions;
        # it must still reject dirty bytes, traversal and a different API target.
        spec=importlib.util.spec_from_file_location('ats_semantics_publisher',TOOL)
        module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
        repo=Path(directory)/'repo';repo.mkdir()
        def git(*parts):return subprocess.run(['git','-C',str(repo),'-c','user.name=Regression','-c','user.email=regression@example.test',*parts],check=True,capture_output=True,text=True).stdout.strip()
        git('init','-q')
        names=['recruitment/settings/channel-sources','recruitment/api/config/channel-sources']
        for name in names:
            dest=repo/'semantic-assets'/(name+'.yaml');dest.parent.mkdir(parents=True,exist_ok=True)
            dest.write_bytes((ROOT/'semantic-assets'/(name+'.yaml')).read_bytes())
        git('add','.');git('commit','-qm','Owned metadata fixture')
        selection=SimpleNamespace(repo=str(repo),asset=names)
        revision,selected=module.selected_sources(selection)
        f.check('Mixed page/API selection uses committed real definitions',sorted(selected),sorted(name+'.yaml' for name in names))
        f.check('Selected metadata retains its Git provenance',revision,git('rev-parse','HEAD'))
        file=repo/'semantic-assets'/(names[0]+'.yaml');original=file.read_text();file.write_text(original+'\n# Uncommitted edit\n')
        try:module.selected_sources(selection);raise AssertionError('Dirty definition accepted')
        except ValueError as error:f.check('Uncommitted page metadata is rejected','Commit the selected asset' in str(error),True)
        file.write_text(original)
        try:module.selected_sources(SimpleNamespace(repo=str(repo),asset=['recruitment/../private']));raise AssertionError('Traversal accepted')
        except ValueError as error:f.check('Metadata selection rejects traversal','canonical' in str(error),True)
        file=repo/'semantic-assets'/(names[1]+'.yaml');doc=yaml.safe_load(file.read_text());doc['invocation']['target']='another-service';file.write_text(yaml.safe_dump(doc));git('add','.');git('commit','-qm','Invalid owned target')
        try:module.selected_sources(selection);raise AssertionError('Different target accepted')
        except ValueError as error:f.check('Mixed metadata rejects an unrelated invocation target','authenticated invocation' in str(error),True)

except Exception as error:
    failure = str(error)
finally:
    f.sql('DROP VIEW IF EXISTS ats_visible.' + probe + ';')
    f.check('Owned access-view fixture is removed', f.sql("SELECT to_regclass('ats_visible." + probe + "') IS NULL"), 't')

print(json.dumps({'checks': f.CHECKS, **({'error': failure} if failure else {})}))
raise SystemExit(1 if failure else 0)
