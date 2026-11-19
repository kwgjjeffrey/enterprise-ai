"""CLI boundaries must preserve explicit asset identity and one section value."""
import contextlib
import importlib.util
import io
from pathlib import Path
import unittest
from unittest.mock import patch

file=Path(__file__).resolve().parents[2]/'skill/recruitment-superpower/action/invoke_a_page.py'
spec=importlib.util.spec_from_file_location('page_cli',file)
cli=importlib.util.module_from_spec(spec)
spec.loader.exec_module(cli)
read_spec=importlib.util.spec_from_file_location('page_state_cli',file.with_name('get_page_state.py'))
read_cli=importlib.util.module_from_spec(read_spec)
read_spec.loader.exec_module(read_cli)

class PageCliTest(unittest.TestCase):
    def test_section_flag_and_json_produce_identical_page_request(self):
        base=['recruitment/applications/detail']
        flag=cli.parse_request(base+['--section','test','--params','{"id":"person","applicationId":"application"}'])
        patch=cli.parse_request(base+['--params','{"id":"person","applicationId":"application","section":"test"}'])
        self.assertEqual(flag,patch)
        self.assertEqual(flag['asset_path'],base[0])

    def test_ambiguous_section_and_non_object_patch_fail_before_runtime(self):
        for args in [[],['page','--params','[]'],['page','--section','test','--params','{"section":"offer"}']]:
            with self.subTest(args=args),contextlib.redirect_stderr(io.StringIO()),self.assertRaises(SystemExit) as result:
                cli.parse_request(args)
            self.assertEqual(result.exception.code,2)

    def test_read_does_not_invent_parameters_or_asset(self):
        self.assertEqual(read_cli.parse_request(['recruitment/talent/list']),{
            'operation':'action.page','asset_path':'recruitment/talent/list','params':None})

    def test_read_rejects_page_fields_and_navigation_before_runtime(self):
        for args in [[],['page','--params','{}'],['page','--section','test'],['page','--open']]:
            with self.subTest(args=args),contextlib.redirect_stderr(io.StringIO()),self.assertRaises(SystemExit) as result:
                read_cli.parse_request(args)
            self.assertEqual(result.exception.code,2)

    def test_invoke_without_an_operation_fails_instead_of_reading_or_opening(self):
        for args in [['page'],['page','--params','{}']]:
            with self.subTest(args=args),contextlib.redirect_stderr(io.StringIO()),self.assertRaises(SystemExit) as result:
                cli.parse_request(args)
            self.assertEqual(result.exception.code,2)
        with patch.object(cli,'request') as transport,self.assertRaises(ValueError):
            cli.invoke('page')
        transport.assert_not_called()

    def test_python_read_preserves_explicit_standalone_instance_without_a_patch(self):
        with patch.object(read_cli,'request',return_value={'ok':True}) as transport:
            self.assertEqual(read_cli.get_page_state('page','runner-instance'),{'ok':True})
        self.assertEqual(transport.call_args.args[0],{'operation':'action.page','asset_path':'page','params':None,'instance_id':'runner-instance'})

    def test_open_is_explicit_and_needs_no_fabricated_page_fields(self):
        self.assertEqual(cli.parse_request(['recruitment/talent/create','--open']),{
            'operation':'action.page','asset_path':'recruitment/talent/create','params':None,'open':True})

if __name__=='__main__':
    unittest.main()
