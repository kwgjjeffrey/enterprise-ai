"""Recovery must preserve write outcomes and keep stdout usable as one JSON result."""
import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

SOURCE=Path(__file__).resolve().parents[2]/'skill/recruitment-superpower/utils/runtime_client.py'

class NativeRecoveryTests(unittest.TestCase):
    def setUp(self):
        spec=importlib.util.spec_from_file_location('native_recovery_test',SOURCE)
        self.client=importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.client)

    def test_unknown_write_outcome_is_not_replayed_after_recovery(self):
        with tempfile.TemporaryDirectory() as temporary:
            channel=Path(temporary)
            (channel/'request').touch()
            with patch.dict(self.client.os.environ,{'ATS_PAGE_BRIDGE':temporary}), patch.object(self.client,'_alive',return_value=True), patch.object(self.client,'_ipc',side_effect=ConnectionError('lost')), patch.object(self.client,'ensure_runtime',return_value=({},{})) as recover, patch.object(self.client.sqlite3,'connect') as database:
                with self.assertRaisesRegex(RuntimeError,'outcome is unknown'):
                    self.client.request({'operation':'action.function','asset_path':'recruitment/api/jobs/create','params':{'title':'A'}})
                recover.assert_called_once()
                database.assert_not_called()

    def test_existing_private_channel_returns_native_dictionary(self):
        with tempfile.TemporaryDirectory() as temporary:
            (Path(temporary)/'request').touch()
            result={'asset_path':'recruitment/talent','ok':True,'state':{'total':3}}
            with patch.dict(self.client.os.environ,{'ATS_PAGE_BRIDGE':temporary}), patch.object(self.client,'_alive',return_value=True), patch.object(self.client,'_ipc',return_value=result), patch.object(self.client,'ensure_runtime') as recover:
                self.assertEqual(self.client.request({'operation':'action.page'}),result)
                recover.assert_not_called()
