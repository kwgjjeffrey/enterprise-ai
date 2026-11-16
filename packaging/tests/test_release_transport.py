"""Network recovery must preserve the release trust boundary and support stock curl."""
import importlib.util
from pathlib import Path
import subprocess
import unittest
from unittest.mock import patch

SOURCE = Path(__file__).resolve().parents[2] / 'skill/recruitment-superpower/setup/scripts/manage_skill_installation.py'


class ReleaseTransportTests(unittest.TestCase):
    def setUp(self):
        spec = importlib.util.spec_from_file_location('release_transport', SOURCE)
        self.client = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.client)

    def test_tls_failure_uses_same_publisher_mirror_with_https_redirects(self):
        url = self.client.RELEASE_BASE + '/versions/0.2.12/runtime.tgz'
        outcomes = [subprocess.CompletedProcess([], 35, b'', b'connection reset'),
                    subprocess.CompletedProcess([], 0, b'verified later', b'')]
        with patch.object(self.client.subprocess, 'run', side_effect=outcomes) as run, patch.object(self.client.time, 'sleep'):
            self.assertEqual(self.client.download(url), b'verified later')
        first, second = [call.args[0] for call in run.call_args_list]
        self.assertIn(url, first)
        self.assertIn('https://github.com/kwgjjeffrey/recruitment-superpower/releases/download/v0.2.12/runtime.tgz', second)
        self.assertIn('--location', second)
        for command in (first, second):
            self.assertNotIn('--insecure', command)
            self.assertNotIn('-k', command)
            self.assertNotIn('--location-trusted', command)
            self.assertIn('=https', command)

    def test_foreign_sources_rejected_before_download_and_size_limit_still_applies(self):
        with patch.object(self.client.subprocess, 'run') as run:
            with self.assertRaises(ValueError):
                self.client.download('https://other.example/versions/0.2.12/runtime.tgz')
            run.assert_not_called()
        with patch.object(self.client.subprocess, 'run', return_value=subprocess.CompletedProcess([], 0, b'too large', b'')):
            with self.assertRaisesRegex(ValueError, 'size limit'):
                self.client.download(self.client.RELEASE_BASE + '/stable.json', limit=2)

    def test_channel_mirror_uses_signed_manifest_and_unknown_paths_have_no_mirror(self):
        self.assertTrue(self.client.release_mirror(self.client.RELEASE_BASE + '/stable.json').endswith('/latest/download/manifest.json'))
        self.assertIsNone(self.client.release_mirror(self.client.RELEASE_BASE + '/versions/../secret'))
