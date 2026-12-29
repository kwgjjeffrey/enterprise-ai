"""Run exactly the Python side of Share in a fresh recipient home."""
import base64
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest import mock
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from build_agent_app_installer import build_installer

ORIGIN = "https://workspace.example"
CONNECTOR = """
import json
from pathlib import Path
def request(action):
    name = action["asset_path"].split("/")[-1]
    assert name in ("inspect", "install")
    with open("calls", "a") as log:
        print(name, file=log)
    release = json.loads(Path("fixture").read_text())
    assert action["params"] == {"code": "01"*32, "digest": release["digest"]}
    return {"data":release}
"""


class SharedInstall(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        build_installer(self.root, ORIGIN)
        self.script = (self.root / "install.py").read_bytes()
        utils = self.root / ".agents/skills/recruitment-superpower/utils"
        utils.mkdir(parents=True)
        (utils / "__init__.py").touch()
        (utils / "runtime_client.py").write_text(CONNECTOR)
        page = {"version": "1.0.0", "buildId": "d5d7cc28-28a6-4a6e-b5f4-e95bc99ab535"}
        app = dict(schemaVersion=1, name="notes", version="1.0.0", components={"page":page})
        digest = hashlib.sha256(json.dumps(app, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
        release = dict(publisher="owner", userId="recipient", origin=ORIGIN, digest=digest,
                       manifest=app, componentVersions={"page":"1.0.0"}, ready=True,
                       id="2bff36b0-104b-457d-8ad7-e641f73c7398", url=ORIGIN+"/mf/users/recipient/pages/notes")
        (self.root / "fixture").write_text(json.dumps(release))
        self.pin = base64.urlsafe_b64encode(bytes.fromhex("01"*32 + digest)).decode().rstrip("=")
        self.ref = "owner/notes@1.0.0#" + self.pin

    def command(self, value):
        result = subprocess.run([sys.executable, "-I", "-", value], cwd=self.root, input=self.script,
                                capture_output=True, env={"HOME": str(self.root), "ATS_WEB_ORIGIN": ORIGIN, "PATH": os.environ["PATH"]})
        self.assertNotIn(self.pin.encode(), result.stdout + result.stderr)
        return result

    def test_page_without_builder_or_maker(self):
        for _ in range(2):
            result = self.command(self.ref)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn(b"Installed owner/notes@1.0.0 (page)", result.stdout)
        self.assertEqual((self.root / "calls").read_text().splitlines(), ["inspect","install"] * 2)
        self.assertFalse((self.root / ".agents/skills/agent-app-builder").exists())
        self.assertEqual(len(list(self.root.glob(".local/share/agent-apps/apps/*/active.json"))), 1)

    def test_standalone_page_uses_its_build_label(self):
        fixture = self.root / "fixture"
        release = json.loads(fixture.read_text())
        app = release["manifest"]
        app["version"] = "page-" + app["components"]["page"]["buildId"].replace("-", "")
        app["components"]["page"]["version"] = "v1"
        release["digest"] = hashlib.sha256(json.dumps(app, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
        fixture.write_text(json.dumps(release))
        pin = base64.urlsafe_b64encode(bytes.fromhex("01"*32 + release["digest"])).decode().rstrip("=")
        self.assertNotEqual(self.command("owner/notes@v2#" + pin).returncode, 0)
        result = self.command("owner/notes@v1#" + pin)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(b"Installed owner/notes@v1 (page)", result.stdout)

    def test_invalid_target_never_installs(self):
        self.assertNotEqual(self.command(self.ref[:-1]).returncode, 0)
        self.assertFalse((self.root / "calls").exists())
        for wrong in ("other/notes@1.0.0", "owner/drafts@1.0.0", "owner/notes@2.0.0"):
            self.assertNotEqual(self.command(wrong + "#" + self.pin).returncode, 0)
        self.assertEqual((self.root / "calls").read_text().splitlines(), ["inspect"] * 3)
        self.assertFalse((self.root / ".local/share/agent-apps").exists())

    def test_first_use_only_bootstraps_the_signed_connector(self):
        import agent_app_install as cli
        library = self.root / "installer.zip"
        with ZipFile(library, "w") as archive:
            archive.writestr("connector.py", "raise AssertionError('Never execute this test file')")
        # Use the packaged modules to exercise the first-use path without
        # starting a real service or authenticating any account in unit tests.
        env = {"HOME": str(self.root / "clean"), "PATH": os.environ["PATH"], "ATS_WEB_ORIGIN": ORIGIN}
        with mock.patch.dict(os.environ, env, clear=True), mock.patch.object(cli, "ORIGIN", ORIGIN), \
                mock.patch.object(sys, "path", [str(Path(__file__).resolve().parents[2] /
                                                        "skill/agent-app-builder"), *sys.path]), \
                mock.patch.object(sys, "platform", "darwin"), mock.patch.object(cli.subprocess, "run") as run:
            from utils import platform_client
            target = Path(env["HOME"]) / ".agents/skills/recruitment-superpower"
            client = target / "utils/runtime_client.py"
            def install(argv, check):
                self.assertTrue(check)
                self.assertEqual(argv[4:], ["install", "--origin", ORIGIN, "--port", "4184", "--target", str(target)])
                client.parent.mkdir(parents=True)
                client.touch()
            run.side_effect = install
            with mock.patch.object(platform_client, "PLATFORM", target):
                cli.ensure_connector(library)
                cli.ensure_connector(library)
                run.assert_called_once()
                client.unlink()
                with self.assertRaisesRegex(ValueError, "Reconnect"):
                    cli.ensure_connector(library)
                run.assert_called_once()

    def test_missing_client_does_not_replace_an_unrelated_entry(self):
        client = self.root / ".agents/skills/recruitment-superpower/utils/runtime_client.py"
        client.rename(client.with_suffix(".backup"))
        result = self.command(self.ref)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(b"Reconnect", result.stderr)
        self.assertFalse(client.exists())
        self.assertFalse((self.root / "calls").exists())

    def test_release_origin_and_repeatability(self):
        for bad in ("http://workspace.example", "https://x.y/download", "https://user@x.y"):
            with self.assertRaises(ValueError):
                build_installer(self.root, bad)
        build_installer(self.root, ORIGIN)
        self.assertEqual(self.script, (self.root / "install.py").read_bytes())

    @unittest.skipUnless(shutil.which("sha256sum"), "Aliyun release toolchain")
    def test_published_installer_is_pinned_across_upgrades(self):
        stage = Path(__file__).resolve().parents[2] / "deploy/aliyun/stage-agent-app-installer.sh"
        public = self.root / "downloads"
        old = self.root / "prior"
        new = self.root / "candidate"
        (old / "agent-app-builder").mkdir(parents=True)
        (old / "agent-app-builder/install.py").write_bytes(self.script)
        new.mkdir()
        command = ["sh", stage, new, old, public]
        subprocess.run(command, check=True)
        pinned = public / "agent-apps" / hashlib.sha256(self.script).hexdigest() / "install.py"
        self.assertEqual(pinned.read_bytes(), self.script)
        subprocess.run(command, check=True)
        updated = self.script + b"\n# new client\n"
        (new / "agent-app-builder/install.py").write_bytes(updated)
        subprocess.run(command, check=True)
        current = public / "agent-apps" / hashlib.sha256(updated).hexdigest() / "install.py"
        self.assertEqual(current.read_bytes(), updated)
        self.assertEqual(pinned.read_bytes(), self.script)
        current.write_bytes(b"damaged")
        self.assertNotEqual(subprocess.run(command, capture_output=True).returncode, 0)
        self.assertEqual(current.read_bytes(), b"damaged")


if __name__ == "__main__":
    unittest.main()
