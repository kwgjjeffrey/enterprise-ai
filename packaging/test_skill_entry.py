"""Lifecycle regression: preserve the registered Skill entry across process startup."""
import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch, MagicMock

spec = importlib.util.spec_from_file_location(
    "recruitment_installer",
    Path(__file__).resolve().parents[1] / "skill/recruitment-superpower/setup/scripts/manage_skill_installation.py",
)
installer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(installer)


class RegisteredEntryTest(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name).resolve()
        self.home = self.root / "store"
        self.release = self.home / "releases/version"
        (self.release / "skill").mkdir(parents=True)
        (self.home / "current").symlink_to(self.release)
        self.entry = self.root / ".agents/skills/recruitment-superpower"
        self.settings = {"origin": "https://recruitment.example", "port": 4184, "skillTarget": str(self.entry)}
        self.versions = {"skill": "0.2.5", "runtime": "0.2.3"}

    def test_started_process_receives_entry_instead_of_resolved_release(self):
        process = MagicMock()
        process.poll.return_value = None
        with patch.object(installer, "probe", side_effect=["stopped", "running"]), \
             patch.object(installer, "managed_runtime", return_value=None), \
             patch.object(installer, "installed_receipt", return_value={"componentVersions": self.versions}), \
             patch.object(installer, "matching_runtime"), \
             patch.object(installer.subprocess, "Popen", return_value=process) as spawn:
            installer.start(self.home, self.settings, no_open=True)
        environment = spawn.call_args.kwargs["env"]
        self.assertEqual(environment["RECRUITMENT_SKILL_DIR"], str(self.entry))
        self.assertEqual(self.entry.resolve(), self.release / "skill")
        self.assertNotEqual(environment["RECRUITMENT_SKILL_DIR"], str(self.entry.resolve()))

    def test_healthy_reuse_restores_missing_registered_link(self):
        running = {**self.versions, "origin": self.settings["origin"], "port": 4184,
                   "runtimeVersion": self.versions["runtime"], "skillVersion": self.versions["skill"]}
        with patch.object(installer, "probe", return_value="running"), \
             patch.object(installer, "managed_runtime", return_value=running), \
             patch.object(installer, "installed_receipt", return_value={"componentVersions": self.versions}), \
             patch.object(installer.subprocess, "Popen") as spawn:
            installer.start(self.home, self.settings, no_open=True)
        self.assertEqual(self.entry.readlink(), self.home / "current/skill")
        spawn.assert_not_called()

    def test_unmanaged_entry_is_retained(self):
        self.entry.mkdir(parents=True)
        marker = self.entry / "user-file"
        marker.write_text("keep")
        with self.assertRaisesRegex(ValueError, "unmanaged Skill directory"):
            installer.start(self.home, self.settings, no_open=True)
        self.assertEqual(marker.read_text(), "keep")


if __name__ == "__main__":
    unittest.main()
