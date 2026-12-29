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
        with patch.object(self.client.subprocess, 'run', side_effect=outcomes) as run, \
             patch.object(self.client.urllib.request, 'build_opener', side_effect=OSError('unreachable')), \
             patch.object(self.client.time, 'sleep'):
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

    def test_python_tls_retries_canonical_origin_before_github(self):
        url = self.client.RELEASE_BASE + '/stable.json'
        reset = subprocess.CompletedProcess([], 35, b'', b'connection reset')
        with patch.object(self.client.subprocess, 'run', return_value=reset) as run, \
             patch.object(self.client.urllib.request, 'build_opener') as build:
            opener = build.return_value
            response = opener.open.return_value.__enter__.return_value
            response.status, response.headers = 200, {}
            response.geturl.return_value = url
            response.read.return_value = b'signed'
            self.assertEqual(self.client.download(url, limit=6), b'signed')
            run.assert_called_once()
            build.assert_called_once_with(self.client.NoRedirect)
            self.assertEqual(opener.open.call_args.args[0].full_url, url)
            response.read.assert_called_once_with(7)
            response.read.return_value = b'toolong'
            with self.assertRaisesRegex(ValueError, 'size limit'):
                self.client.download(url, limit=6)
            response.geturl.return_value = 'https://other.example/stable.json'
            with self.assertRaisesRegex(ValueError, 'Unexpected response'):
                self.client.download(url)
            with self.assertRaisesRegex(ValueError, 'redirected'):
                self.client.NoRedirect().redirect_request()

    def test_partial_python_response_uses_mirror_and_quick_check_never_retries(self):
        url = self.client.RELEASE_BASE + '/stable.json'
        reset = subprocess.CompletedProcess([], 35, b'', b'connection reset')
        mirror = subprocess.CompletedProcess([], 0, b'complete', b'')
        with patch.object(self.client.subprocess, 'run', side_effect=[reset, reset, mirror]), \
             patch.object(self.client.urllib.request, 'build_opener') as build, \
             patch.object(self.client.time, 'sleep'):
            with self.assertRaisesRegex(ValueError, 'timed out'):
                self.client.download(url, timeout=3)
            build.assert_not_called()
            response = build.return_value.open.return_value.__enter__.return_value
            response.status, response.headers = 200, {'Content-Length': '8'}
            response.geturl.return_value = url
            response.read.return_value = b'part'
            self.assertEqual(self.client.download(url), b'complete')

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
