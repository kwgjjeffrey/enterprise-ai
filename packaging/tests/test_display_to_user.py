"""Display XML is part of tool output; ordinary CLI/import contracts stay intact."""
import contextlib
from decimal import Decimal
import io
import json
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch
import xml.etree.ElementTree as ET

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'skill/recruitment-superpower'))
from utils.display_to_user import display_result
from utils import runtime_client


class DisplayToUserTests(unittest.TestCase):
    def test_xml_escapes_data_and_preserves_exact_sql_numbers(self):
        text = '</display_to_user> & "quoted"\n<display_to_user/>'
        data = {'columns': [{'name': text, 'type': 'NUMERIC'}], 'rows': [[Decimal('12345678901234567890.123456789')]], 'rowCount': 1, 'truncated': False, 'limit': 200}
        with patch.dict(os.environ, {'ATS_PAGE_BRIDGE': '/chat-channel'}), contextlib.redirect_stdout(io.StringIO()) as output:
            display_result({'operation': 'action.sql', 'sql': text}, {'ok': True, 'data': data})
        printed = output.getvalue()
        self.assertEqual(len(printed.splitlines()), 1)
        element = ET.fromstring(printed)
        self.assertEqual(element.tag, 'display_to_user')
        self.assertEqual(element.attrib['type'], 'sql')
        self.assertEqual(len(element.attrib['id']), 32)
        decoded = json.loads(element.text, parse_float=Decimal)
        self.assertEqual(decoded['sql'], text)
        self.assertEqual(decoded['data']['rows'], data['rows'])
        self.assertEqual(decoded['data']['columns'], data['columns'])

    def test_page_prints_final_reply_parameters_not_the_request_delta(self):
        reply = {'ok': True, 'asset_path': 'recruitment/talent/list', 'section': 'main', 'params': {'q': 'Alice', 'location': 'Shanghai', 'availability': None, 'page': 1}, 'state': {'items': []}}
        with patch.object(runtime_client, '_request', return_value=reply), patch.dict(os.environ, {'ATS_PAGE_BRIDGE': '/chat-channel'}), contextlib.redirect_stdout(io.StringIO()) as output:
            actual = runtime_client.request({'operation': 'action.page', 'params': {'q': 'Alice'}})
        self.assertIs(actual, reply)
        record = json.loads(ET.fromstring(output.getvalue()).text)
        self.assertEqual(record['data']['params'], reply['params'])
        self.assertNotIn('state', record['data'])

    def test_page_state_reads_keep_the_business_reply_without_display_xml(self):
        reply = {'ok': True, 'asset_path': 'recruitment/talent/list', 'section': 'main', 'phase': 'observed', 'params': {'q': 'old-search', 'location': '', 'availability': 'open', 'page': 1}, 'state': {'items': []}}
        for params in (None, {}):
            action = {'operation': 'action.page', 'asset_path': reply['asset_path'], 'params': params}
            with self.subTest(params=params), patch.object(runtime_client, '_request', return_value=reply) as transport, patch.dict(os.environ, {'ATS_PAGE_BRIDGE': '/chat-channel'}), contextlib.redirect_stdout(io.StringIO()) as output:
                self.assertEqual(runtime_client.display(action), 0)
                self.assertIsNone(transport.call_args.args[0]['params'])
            self.assertEqual(json.loads(output.getvalue()), reply)
            self.assertNotIn('<display_to_user', output.getvalue())

    def test_read_then_filter_prints_only_the_filtered_page_card(self):
        reply = {'ok': True, 'asset_path': 'recruitment/talent/list', 'section': 'main', 'phase': 'observed', 'params': {'q': '', 'location': 'London, UK', 'availability': 'open', 'minExperience': None, 'page': 1}}
        for patch_value in ({'location': 'London, UK', 'q': ''}, {'location': None}, {'q': ''}):
            with self.subTest(patch=patch_value), patch.dict(os.environ, {'ATS_PAGE_BRIDGE': '/chat-channel'}), contextlib.redirect_stdout(io.StringIO()) as output:
                display_result({'operation': 'action.page', 'params': None}, reply)
                display_result({'operation': 'action.page', 'params': {}}, reply)
                display_result({'operation': 'action.page', 'params': patch_value}, reply)
            records = output.getvalue().splitlines()
            self.assertEqual(len(records), 1)
            self.assertEqual(json.loads(ET.fromstring(records[0]).text)['data']['params'], reply['params'])

    def test_outside_chat_and_errors_do_not_change_stdout(self):
        with patch.dict(os.environ, {}, clear=True), contextlib.redirect_stdout(io.StringIO()) as output:
            display_result({'operation': 'action.page'}, {'ok': True, 'asset_path': 'page', 'params': {}})
        self.assertEqual(output.getvalue(), '')
        with patch.dict(os.environ, {'ATS_PAGE_BRIDGE': '/chat-channel'}), contextlib.redirect_stdout(io.StringIO()) as output:
            display_result({'operation': 'action.sql'}, {'ok': False, 'error': {'message': 'Denied'}})
        self.assertEqual(output.getvalue(), '')

    def test_explicit_open_displays_a_page_without_field_parameters(self):
        reply = {'ok': True, 'asset_path': 'recruitment/talent/create', 'params': {'name': ''}}
        with patch.dict(os.environ, {'ATS_PAGE_BRIDGE': '/chat-channel'}), contextlib.redirect_stdout(io.StringIO()) as output:
            display_result({'operation': 'action.page', 'params': None, 'open': True}, reply)
        self.assertEqual(ET.fromstring(output.getvalue()).attrib['type'], 'page')


if __name__ == '__main__':
    unittest.main()
