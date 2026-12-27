"""Offline lifecycle tests. Uses the installed maker, Git and Cargo, with isolated user state."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from types import SimpleNamespace
from unittest import TestCase, main, mock
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT))
from project.create_agent_app import create
from release.build_agent_app import build, check
from setup import install_agent_app as setup, manage_app_service as service
from utils.app_files import read, sha


def release_fields(manifest):
    raw = json.dumps(manifest, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return {"id": str(uuid4()), "manifest": manifest, "ready": True,
            "digest": sha(raw.encode()), "origin": "https://example.invalid",
            "publisher": "developer", "userId": "recipient",
            "componentVersions": {k: v["version"] for k, v in manifest["components"].items()}}


class Lifecycle(TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(dir="/tmp")
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.app = self.root / "project"
        self.home = self.root / "state"
        self.skills = self.root / "registrations"
        self.trusted = self.root / "skills-alias"
        self.trusted.symlink_to(self.skills, target_is_directory=True)
        self.env = {"AGENT_SKILLS_DIR": str(self.skills), "AGENT_APPS_HOME": str(self.home),
                    "RECRUITMENT_HOME": str(self.root / "profile"),
                    "ATS_WEB_ORIGIN": "https://example.invalid"}
        for patch in (mock.patch.dict(os.environ, self.env), mock.patch.object(setup, "HOME", self.home),
                      mock.patch.object(service, "HOME", self.home), mock.patch.object(setup, "TARGETS", self.skills)):
            patch.start()
            self.addCleanup(patch.stop)
        self.args = SimpleNamespace(name="worker-test", components="skill,daemon", directory=self.app,
                                    repository=None, title="短句统计", fork=None)

    def command(self, *args):
        result = subprocess.check_output([sys.executable, "-I", str(ROOT / "project/scripts/manage_agent_app.py"),
                                          *args], cwd=self.root, text=True)
        return json.loads(result)

    def package(self):
        def git(*args):
            subprocess.run(["git", "-c", "user.name=Test", "-c", "user.email=test@example.invalid", *args],
                           cwd=self.app, stdout=subprocess.PIPE, check=True)
        if not (self.app / ".git").exists():
            git("init", "--quiet")
        git("add", ".")
        git("commit", "--quiet", "-m", "Package current example")
        folder = Path(build(self.app)["artifact"])
        return release_fields(read(folder / "manifest.json")), folder

    def test_inputs(self):
        for parts in ("", "skill,skill", "unknown", "page,local-runtime"):
            self.args.components = parts
            with self.assertRaises(ValueError):
                create(self.args)
            self.assertFalse(self.app.exists())
        self.args.components = "daemon"
        create(self.args)
        with self.assertRaisesRegex(ValueError, "new directory"):
            create(self.args)
        self.assertFalse((self.app / "page").exists())
        self.assertFalse((self.app / "skill").exists())

    def test_components_and_versions(self):
        create(self.args)
        self.assertEqual(check(self.app)["checked"], ["skill", "daemon"])
        release, out = self.package()
        target = self.skills / self.args.name
        target.mkdir(parents=True)
        with self.assertRaisesRegex(ValueError, "another installation"):
            setup.install(release, source=out)
        self.assertFalse(target.is_symlink())
        target.rmdir()
        bad = read(out / "manifest.json")
        bad["components"]["daemon"]["platform"] = "other-cpu"
        with self.assertRaisesRegex(ValueError, "other-cpu"):
            setup.install(release_fields(bad), source=out)
        self.assertFalse(target.exists())
        with self.assertRaisesRegex(ValueError, "digest"):
            setup.install(release | {"digest": "0" * 64}, source=out)
        first = setup.install(release, source=out)
        self.assertEqual(first["daemon"]["state"], "stopped")
        self.assertEqual(setup.install(release, source=out), first)
        self.assertTrue(target.is_symlink())
        entry = target / "SKILL.md"
        initial = entry.read_bytes()
        with mock.patch.object(setup, "TARGETS", self.trusted):
            self.assertEqual(setup.install(release, source=out), first)
        with mock.patch.object(setup, "TARGETS", self.root / "unrelated"):
            with self.assertRaisesRegex(ValueError, "registered elsewhere"):
                setup.install(release, source=out)

        for f in ("agent-app.json", "skill/skill-project.json", "local-runtime/Cargo.toml", "local-runtime/Cargo.lock"):
            file = self.app / f
            file.write_text(file.read_text().replace("0.1.0", "0.1.1"))
        (self.app / "skill/SKILL.md").write_bytes(initial + b"\nNew revision.\n")
        update, stage = self.package()
        worker = self.command("start", first["id"])
        try:
            self.assertEqual(self.command("start", first["id"])["pid"], worker["pid"])
            self.assertEqual(self.command("measure", first["id"], "七 里"), {"words": 2, "characters": 3})
            with self.assertRaisesRegex(ValueError, "Stop"):
                setup.install(update, source=stage)
            self.assertEqual(entry.read_bytes(), initial)
        finally:
            self.command("stop", first["id"])
        second = setup.install(update, source=stage)
        self.assertIn(b"New revision", entry.read_bytes())
        self.assertEqual(self.command("rollback", second["id"])["id"], first["id"])
        self.assertEqual(entry.read_bytes(), initial)
        binary = Path(second["artifact"]) / "daemon"
        binary.chmod(0o700)
        binary.write_bytes(b"altered")
        with self.assertRaisesRegex(ValueError, "checksum"):
            setup.install(update, source=stage)
        self.assertEqual(entry.read_bytes(), initial)
        self.assertEqual(self.command("status", first["id"])["version"], "0.1.0")


if __name__ == "__main__":
    main()
