"""Regression checks for atomic component installation and recovery."""
import base64
import fcntl
import gzip
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "skill/recruitment-superpower/setup/scripts/manage_skill_installation.py"


def archive(files):
    result = io.BytesIO()
    # Identical fixture components share an immutable URL and must have identical bytes.
    with gzip.GzipFile(fileobj=result, mode="wb", mtime=0) as compressed:
        with tarfile.open(fileobj=compressed, mode="w") as bundle:
            for name, data in files.items():
                content = data.encode()
                info = tarfile.TarInfo("package/" + name)
                info.size = len(content)
                info.mode = 0o755 if name == "ats-daemon" else 0o644
                bundle.addfile(info, io.BytesIO(content))
    return result.getvalue()


class InstallationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="recruitment-install-test-")
        self.root = Path(self.temp.name).resolve()
        spec = importlib.util.spec_from_file_location("installation_test", SOURCE)
        self.client = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.client)
        self.key = self.root / "key.pem"
        subprocess.run(["openssl", "genrsa", "-out", str(self.key), "2048"], check=True, capture_output=True)
        self.client.PUBLIC_KEY = subprocess.check_output(
            ["openssl", "rsa", "-in", str(self.key), "-pubout"], stderr=subprocess.DEVNULL)
        self.downloads = {}
        self.client.download = lambda url, *args, **kwargs: self.downloads[url]
        self.home = self.root / "store"
        self.target = self.root / "skills/recruitment-superpower"
        self.v1 = self.release("0.1.0", "0.1.0")
        self.v2 = self.release("0.1.1", "0.1.0")

    def tearDown(self):
        self.temp.cleanup()

    def entry(self, version, name, content):
        url = self.client.RELEASE_BASE + "/versions/" + version + "/" + name
        self.downloads[url] = content
        return {"url": url, "sha256": hashlib.sha256(content).hexdigest(), "size": len(content)}

    def release(self, skill_version, runtime_version, runtime_files=None):
        files = {name: "" for name in (
            "SKILL.md", "setup.sh", "action/invoke_a_page.py", "action/get_page_state.py",
            "setup/scripts/manage_skill_installation.py", "utils/runtime_client.py", "action/call_a_function.py", "action/run_sql.py")}
        files["skill-project.json"] = json.dumps({"name": self.client.NAME, "version": skill_version})
        skill = self.entry(skill_version, "skill.tgz", archive(files))
        runtime = self.entry("runtime-" + runtime_version, "runtime.tgz",
                             archive({"ats-daemon": "#!/bin/sh\necho recruitment-daemon " + runtime_version + "\n", **(runtime_files or {})}))
        manifest = {"schemaVersion": 1, "package": self.client.NAME, "version": skill_version,
                    "sourceCommit": "a" * 40, "components": {
                        "skill": {"version": skill_version, "artifact": skill},
                        "runtime": {"version": runtime_version, "artifacts": {self.client.target_platform(): runtime}},
                    }}
        payload = json.dumps(manifest).encode()
        signature = subprocess.check_output(["openssl", "dgst", "-sha256", "-sign", str(self.key)], input=payload)
        url = self.client.RELEASE_BASE + "/versions/" + skill_version + "/manifest.json"
        self.downloads[url] = json.dumps({"payload": base64.b64encode(payload).decode(),
                                         "signature": base64.b64encode(signature).decode()}).encode()
        return url

    def install(self, url):
        return self.client.install(self.home, self.target, url, "https://example.test", 4184)

    def test_native_picker_is_reachable_beside_launcher_and_missing_link_is_repaired(self):
        native='Recruitment Path Picker.app/Contents/MacOS/ats-daemon'
        manifest=self.release('0.1.2','0.1.1',{native:'native helper bytes'})
        self.install(manifest)
        binary=self.home/'current/skill/local-runtime/bin/ats-daemon'
        picker=binary.parent/'Recruitment Path Picker.app'
        self.assertEqual((picker/'Contents/MacOS/ats-daemon').read_text(),'native helper bytes')
        picker.unlink()
        self.install(manifest)
        self.assertEqual((picker/'Contents/MacOS/ats-daemon').read_text(),'native helper bytes')

    def test_update_retains_data_and_rollback(self):
        self.install(self.v1)
        first = (self.home / "current").resolve()
        data = self.home / "data/artifacts/resume.txt"
        data.parent.mkdir(parents=True)
        data.write_text("keep")
        updated = self.install(self.v2)
        self.assertEqual(updated["componentVersions"], {"skill": "0.1.1", "runtime": "0.1.0"})
        self.assertEqual(data.read_text(), "keep")
        args = ["setup", "rollback", "--home", str(self.home), "--target", str(self.target)]
        with patch.object(sys, "argv", args):
            self.client.main()
        self.assertEqual((self.home / "current").resolve(), first)
        self.assertEqual(data.read_text(), "keep")

    def npx_entry(self, version, source="kwgjjeffrey/recruitment-superpower"):
        self.target.mkdir(parents=True, exist_ok=True)
        (self.target / 'skill-project.json').write_text(json.dumps({'name':self.client.NAME,'version':version}))
        (self.target.parents[1] / '.skill-lock.json').write_text(json.dumps({'skills':{self.client.NAME:{'sourceType':'github','source':source,'skillPath':'skills/recruitment-superpower/SKILL.md'}}}))

    def test_runtime_install_preserves_npx_owned_skill_directory(self):
        self.npx_entry('0.1.0')
        marker=self.target/'npx-installed-file';marker.write_text('preserve npx ownership')
        self.install(self.v1)
        self.assertFalse(self.target.is_symlink())
        self.assertEqual(marker.read_text(),'preserve npx ownership')
        self.assertTrue((self.home/'current/skill/local-runtime/bin/ats-daemon').is_file())
        self.assertEqual(json.loads((self.home/'settings.json').read_text())['skillManager'],'npx-skills')
        first=(self.home/'current').resolve()
        with self.assertRaisesRegex(ValueError,'npx skills update'):
            self.install(self.v2)
        self.assertEqual((self.home/'current').resolve(),first)
        self.npx_entry('0.1.1')
        self.install(self.v2)
        self.assertFalse(self.target.is_symlink())
        self.assertEqual(marker.read_text(),'preserve npx ownership')

    def test_npx_lock_from_another_source_does_not_adopt_unknown_directory(self):
        self.npx_entry('0.1.0',source='another-owner/unrelated-skill')
        marker=self.target/'user-file';marker.write_text('keep')
        with self.assertRaisesRegex(ValueError,'Another Skill installation'):
            self.install(self.v1)
        self.assertEqual(marker.read_text(),'keep')

    def test_start_aligns_runtime_after_npx_updated_the_skill(self):
        self.npx_entry('0.1.0')
        self.install(self.v1)
        self.npx_entry('0.1.1')
        metadata={'name':self.client.NAME,'version':'0.1.1','componentVersions':{'skill':'0.1.1','runtime':'0.1.0'}}
        (self.target/'skill-project.json').write_text(json.dumps(metadata))
        args=['setup','start','--home',str(self.home),'--target',str(self.target),'--manifest-url',self.v2,'--no-open']
        with patch.object(sys,'argv',args),patch.object(self.client,'start') as start:
            self.client.main()
        self.assertEqual(self.client.installed_receipt(self.home)['componentVersions'],metadata['componentVersions'])
        self.assertEqual(json.loads((self.target/'skill-project.json').read_text()),metadata)
        start.assert_called_once()

    def test_same_runtime_content_can_be_reused_from_a_new_release_url(self):
        self.install(self.v1)
        envelope=json.loads(self.downloads[self.v2])
        manifest=json.loads(base64.b64decode(envelope['payload']))
        artifact=manifest['components']['runtime']['artifacts'][self.client.target_platform()]
        new_url=self.client.RELEASE_BASE+'/versions/0.1.1/runtime-identical.tgz'
        self.downloads[new_url]=self.downloads[artifact['url']]
        artifact['url']=new_url
        payload=json.dumps(manifest).encode()
        signature=subprocess.check_output(['openssl','dgst','-sha256','-sign',str(self.key)],input=payload)
        self.downloads[self.v2]=json.dumps({'payload':base64.b64encode(payload).decode(),'signature':base64.b64encode(signature).decode()}).encode()
        installed=self.install(self.v2)
        self.assertEqual(installed['componentVersions']['runtime'],'0.1.0')
        self.assertEqual(len(list((self.home/'packages/runtime').iterdir())),1)

    def test_corrupt_download_and_bad_signature_keep_active(self):
        self.install(self.v1)
        first = (self.home / "current").resolve()
        url = self.client.RELEASE_BASE + "/versions/0.1.1/skill.tgz"
        self.downloads[url] = b"corrupted"
        with self.assertRaisesRegex(ValueError, "checksum"):
            self.install(self.v2)
        self.assertEqual((self.home / "current").resolve(), first)
        envelope = json.loads(self.downloads[self.v2])
        envelope["payload"] = base64.b64encode(b"{}").decode()
        self.downloads[self.v2] = json.dumps(envelope).encode()
        with self.assertRaisesRegex(ValueError, "signature"):
            self.install(self.v2)
        self.assertEqual((self.home / "current").resolve(), first)

    def test_same_version_reentry_and_install_lock(self):
        self.install(self.v1)
        first = (self.home / "current").resolve()
        self.install(self.v1)
        self.assertEqual((self.home / "current").resolve(), first)
        with (self.home / ".installation.lock").open("a+") as held:
            fcntl.flock(held, fcntl.LOCK_EX | fcntl.LOCK_NB)
            with self.assertRaisesRegex(ValueError, "in progress"):
                self.install(self.v2)

    def test_rejects_archive_escape_and_unmanaged_target(self):
        malicious = archive({"../escape": "bad"})
        with self.assertRaisesRegex(ValueError, "unsafe"):
            self.client.extract_package(malicious, self.root / "extract")
        self.target.mkdir(parents=True)
        with self.assertRaisesRegex(ValueError, "Another Skill"):
            self.install(self.v1)
        self.assertFalse((self.home / "current").exists())

    def test_damaged_managed_components_are_replaced_without_losing_user_data(self):
        self.install(self.v1)
        runtime=self.home / "current/skill/local-runtime/bin/ats-daemon"
        runtime.write_text("broken executable")
        missing=self.home / "current/skill/action/call_a_function.py"
        missing.unlink()
        self.install(self.v1)
        self.assertTrue(missing.is_file())
        version=subprocess.check_output([str(runtime),"--version"],text=True).strip()
        self.assertEqual(version,"recruitment-daemon 0.1.0")
        self.assertEqual(len(list((self.home / "cache/damaged").iterdir())),2)

    def test_failed_start_does_not_persist_requested_origin_or_port(self):
        self.install(self.v1)
        before=(self.home/'settings.json').read_text()
        for command in ('start','restart'):
            args=['setup',command,'--home',str(self.home),'--origin','https://changed.example.test','--port','4195','--no-open']
            with patch.object(sys,'argv',args),patch.object(self.client,'start',side_effect=ValueError('Port is occupied')),patch.object(self.client,'stop') as stop:
                with self.assertRaisesRegex(ValueError,'occupied'):self.client.main()
                stop.assert_not_called()
            self.assertEqual((self.home/'settings.json').read_text(),before)

    def test_shutdown_connection_reset_is_a_transient_probe_result(self):
        with patch.object(self.client.urllib.request, "build_opener") as opener:
            opener.return_value.open.side_effect = ConnectionResetError("closing listener")
            self.assertEqual(self.client.probe("https://example.test", 4184), "conflict")


if __name__ == "__main__":
    unittest.main()
