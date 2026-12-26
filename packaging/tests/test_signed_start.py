"""Opt-in acceptance against the official signed channel, using a disposable HOME."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import importlib.util
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
from threading import Thread
import unittest
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[2]
NAME = "recruitment-superpower"
SKILL = ROOT / "skill" / NAME
INSTALLER = SKILL / "setup/scripts/manage_skill_installation.py"


def developer_fixture(user):
    # Copy just the checkout identity markers. Never run code from the old link.
    root = user / "my_code/ATS"
    source = root / "skill" / NAME
    (root / ".git").mkdir(parents=True)
    (source / "local-runtime").mkdir(parents=True)
    shutil.copyfile(ROOT / "release.json", root / "release.json")
    for name in ("SKILL.md", "skill-project.json", "local-runtime/Cargo.toml"):
        shutil.copyfile(SKILL / name, source / name)
    target = user / ".agents/skills" / NAME
    target.parent.mkdir(parents=True)
    target.symlink_to(source, target_is_directory=True)
    return target, source


class EntryGuardTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="ats-entry-guard-")
        self.addCleanup(temporary.cleanup)
        self.user = Path(temporary.name).resolve()
        environment = patch.dict(os.environ, HOME=str(self.user))
        environment.start()
        self.addCleanup(environment.stop)
        self.store = self.user / "store"
        self.store.mkdir()
        self.target, self.source = developer_fixture(self.user)
        spec = importlib.util.spec_from_file_location("entry_installer", INSTALLER)
        self.client = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.client)
        self.versions = self.client.read_json(self.source / "skill-project.json")["componentVersions"]

    def test_failed_activation_restores_link_and_preserves_existing_backups(self):
        prior = self.store / "backups/ats-developer-entry-preserved"
        prior.parent.mkdir()
        prior.write_text("preserve")
        with self.assertRaisesRegex(OSError, "settings unavailable"):
            with self.client.registered_skill(self.store, self.target, self.versions):
                self.assertEqual(self.target.readlink(), self.store / "current/skill")
                raise OSError("settings unavailable")
        self.assertEqual(self.target.readlink(), self.source)
        self.assertEqual(prior.read_text(), "preserve")

    def test_source_identity_path_and_backup_location_are_required(self):
        metadata = self.source / "skill-project.json"
        saved = metadata.read_bytes()
        metadata.write_text(json.dumps({**self.client.read_json(metadata), "sourceRepository": "unrelated"}))
        with self.assertRaisesRegex(ValueError, "Another Skill"):
            self.client.entry_kind(self.store, self.target, self.versions)
        metadata.write_bytes(saved)
        alias = self.user / "unrelated"
        alias.symlink_to(self.source)
        for destination in (alias, self.user / "missing", Path("../relative/skill") / NAME):
            self.target.unlink()
            self.target.symlink_to(destination)
            with self.assertRaisesRegex(ValueError, "Another Skill"):
                self.client.entry_kind(self.store, self.target, self.versions)
            self.assertEqual(self.target.readlink(), destination)
        self.target.unlink()
        self.target.symlink_to(self.source)
        (self.store / "backups").symlink_to(self.source)
        with self.assertRaisesRegex(ValueError, "backup directory"):
            with self.client.registered_skill(self.store, self.target, self.versions):
                self.fail("Activation must not reach the source tree.")
        self.assertEqual(self.target.readlink(), self.source)
        self.assertFalse(list(self.source.glob("ats-developer-entry-*")))

    def test_verified_developer_reentry_reuses_running_runtime_without_downloading(self):
        origin = "https://example.test"
        settings = {"origin": origin, "port": 47901, "skillTarget": str(self.target)}
        running = {"origin": origin, "port": settings["port"],
                   "runtimeVersion": self.versions["runtime"], "skillVersion": self.versions["skill"]}
        with patch.object(self.client, "installed_receipt", return_value={"componentVersions": self.versions}), \
             patch.object(self.client, "probe", return_value="running"), \
             patch.object(self.client, "managed_runtime", return_value=running), \
             patch.object(self.client, "download") as download, \
             patch.object(self.client, "stop") as stop, \
             patch.object(self.client.subprocess, "Popen") as spawn:
            for _ in range(2):
                self.client.start(self.store, settings, no_open=True)
            download.assert_not_called()
            stop.assert_not_called()
            spawn.assert_not_called()
        self.assertEqual(self.target.readlink(), self.store / "current/skill")
        backups = list((self.store / "backups").iterdir())
        self.assertEqual([link.readlink() for link in backups], [self.source])


@unittest.skipUnless(os.environ.get("RECRUITMENT_TEST_SIGNED_CHANNEL") == "1",
                     "Set RECRUITMENT_TEST_SIGNED_CHANNEL=1 to download real signed components.")
class SignedStartTests(unittest.TestCase):
    def test_failed_first_start_recovery_and_repeated_start(self):
        with tempfile.TemporaryDirectory(prefix="ats-signed-start-") as temporary:
            user = Path(temporary).resolve()
            store = user / ".local/share" / NAME
            target, source = developer_fixture(user)
            original = (source / "skill-project.json").read_bytes()
            env = {key: value for key, value in os.environ.items()
                   if key.lower() in ("path", "https_proxy", "http_proxy", "no_proxy", "all_proxy")}
            env.update(HOME=str(user), RECRUITMENT_HOME=str(store), TMPDIR=str(user))

            def run(command, port, success=True):
                result = subprocess.run(
                    [sys.executable, "-B", str(INSTALLER), command, "--no-open",
                     "--origin", "https://recruitment.zhiyuanwangluo.online", "--port", str(port)],
                    env=env, cwd=user, capture_output=True, text=True, timeout=240,
                )
                self.assertEqual(result.returncode, 0 if success else 1, result.stdout + result.stderr)
                return result

            # An unrelated listener must survive a failed first launch.
            with ThreadingHTTPServer(("127.0.0.1", 0), BaseHTTPRequestHandler) as server:
                thread = Thread(target=server.serve_forever, daemon=True)
                thread.start()
                try:
                    result = run("start", server.server_port, success=False)
                    self.assertIn("occupied", result.stderr)
                    self.assertTrue(thread.is_alive())
                finally:
                    server.shutdown()
                    thread.join()
            self.assertEqual(target.readlink(), source)
            self.assertFalse((store / "current").is_symlink())
            self.assertFalse((store / "settings.json").exists())
            with socket.socket() as reservation:
                reservation.bind(("127.0.0.1", 0))
                port = reservation.getsockname()[1]
            discovery = store / "runtime.json"
            try:
                run("start", port)
                first = json.loads(discovery.read_text())
                self.assertEqual(first["port"], port)
                self.assertEqual(target.readlink(), store / "current/skill")
                self.assertTrue((target / "SKILL.md").is_file())
                receipt = json.loads((store / "current/receipt.json").read_text())
                self.assertEqual(receipt["componentVersions"],
                                 {"skill": first["skillVersion"], "runtime": first["runtimeVersion"]})
                backups = list((store / "backups").glob("ats-developer-entry-*"))
                self.assertTrue(backups)
                self.assertTrue(all(link.readlink() == source for link in backups))
                self.assertIn("already running", run("start", port).stdout)
                self.assertEqual(json.loads(discovery.read_text()), first)
                self.assertEqual(list((store / "backups").glob("ats-developer-entry-*")), backups)
                self.assertEqual((source / "skill-project.json").read_bytes(), original)
                self.assertEqual((store / "settings.json").stat().st_mode & 0o777, 0o600)
                self.assertEqual(store.stat().st_mode & 0o777, 0o700)
            finally:
                if discovery.is_file() and json.loads(discovery.read_text())["port"] == port:
                    run("stop", port)


if __name__ == "__main__":
    unittest.main()
