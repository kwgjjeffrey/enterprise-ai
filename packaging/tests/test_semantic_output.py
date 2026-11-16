"""Consumer output must remain YAML-safe on a bare Python installation."""
import contextlib
import io
import json
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch

SKILL = Path(__file__).resolve().parents[2] / 'skill/recruitment-superpower'
sys.path.insert(0, str(SKILL))
from utils import runtime_client
from utils._vendor import yaml
from utils.yaml_output import render


class SemanticOutputTests(unittest.TestCase):
    def test_yaml_round_trip_preserves_business_values_and_nested_structure(self):
        value = {'entities': [{'type': 'page', 'asset_path': 'recruitment/talent/list',
                  'description': '找人: search\nFollow applications',
                  'values': ['true', 'yes', '2026-11-14', '', None, 3, False]}],
                 'revision': '012345'}
        output = render(value)
        self.assertTrue(output.startswith('entities:\n'))
        self.assertIn('  - type: page\n', output)
        self.assertEqual(yaml.safe_load(output), value)

    def test_yaml_success_and_failure_keep_exit_status_and_do_not_print_json(self):
        for value, code in [({'type': 'view', 'semantic_ref': 'app/detail/test'}, 0),
                            ({'ok': False, 'error': {'message': 'Permission denied'}}, 1)]:
            with patch.object(runtime_client, 'request', return_value=value), contextlib.redirect_stdout(io.StringIO()) as output:
                self.assertEqual(runtime_client.display({}, output='yaml'), code)
            self.assertEqual(yaml.safe_load(output.getvalue()), value)
            self.assertFalse(output.getvalue().startswith('{'))

    def test_action_json_and_python_return_contract_are_unchanged(self):
        value = {'ok': True, 'phase': 'observed', 'state': {'items': []}}
        with patch.object(runtime_client, 'request', return_value=value), contextlib.redirect_stdout(io.StringIO()) as output:
            self.assertEqual(runtime_client.display({}), 0)
        self.assertEqual(json.loads(output.getvalue()), value)

    def test_emitter_works_without_site_packages(self):
        code = 'import sys;sys.path.insert(0,sys.argv[1]);from utils.yaml_output import render;print(render({"entities": []}),end="")'
        result = subprocess.run([sys.executable, '-S', '-c', code, str(SKILL)],
                                capture_output=True, text=True, check=True)
        self.assertEqual(result.stdout, 'entities: []\n')


if __name__ == '__main__':
    unittest.main()
