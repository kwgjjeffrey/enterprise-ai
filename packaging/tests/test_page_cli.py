"""CLI boundaries must preserve explicit asset identity and one section value."""
import contextlib
import importlib.util
import io
from pathlib import Path
import unittest

file=Path(__file__).resolve().parents[2]/'skill/recruitment-superpower/action/invoke_a_page.py'
spec=importlib.util.spec_from_file_location('page_cli',file)
cli=importlib.util.module_from_spec(spec)
spec.loader.exec_module(cli)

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
        self.assertEqual(cli.parse_request(['recruitment/talent/list']),{
            'operation':'action.page','asset_path':'recruitment/talent/list','params':None})

    def test_open_is_explicit_and_needs_no_fabricated_page_fields(self):
        self.assertEqual(cli.parse_request(['recruitment/talent/create','--open']),{
            'operation':'action.page','asset_path':'recruitment/talent/create','params':None,'open':True})

if __name__=='__main__':
    unittest.main()
