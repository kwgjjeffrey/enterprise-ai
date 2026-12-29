"""Offline lifecycle tests. Uses the installed maker, Git, shared runtime and a legacy fixture, with isolated user state."""
from contextlib import closing
from io import BytesIO
import json
import os
from pathlib import Path
import subprocess
import sqlite3
import sys
import tarfile
import tempfile
from types import SimpleNamespace
from unittest import TestCase, main, mock
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT))
from project import bindings
from project.create_agent_app import create
from release.build_agent_app import build, check
from setup import install_agent_app as setup, manage_app_service as service, resolve_skill_installer as tools
from utils.app_files import platform_name, read, sha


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
        # Prefer a just-built candidate, otherwise exercise the installed connector.
        candidate = ROOT.parents[1] / "target/debug/ats-daemon"
        if candidate.is_file():
            engine = Path(self.env["RECRUITMENT_HOME"]) / "current/skill/local-runtime/bin/ats-daemon"
            engine.parent.mkdir(parents=True)
            engine.symlink_to(candidate)
        for patch in (mock.patch.dict(os.environ, self.env), mock.patch.object(setup, "HOME", self.home),
                      mock.patch.object(service, "HOME", self.home), mock.patch.object(setup, "TARGETS", self.skills)):
            patch.start()
            self.addCleanup(patch.stop)
        self.args = SimpleNamespace(name="worker-test", components="skill,local", directory=self.app,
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
        for parts in ("", "local,daemon", "skill,skill", "unknown", "page,local-runtime"):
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
        self.assertTrue((self.app / "local/app.json").is_file())
        self.assertFalse((self.app / "local-runtime").exists())
        self.assertEqual(read(self.app / "agent-app.json")["components"], ["local"])

    def test_fresh_recipient_uses_verified_temporary_tool(self):
        self.args.components = "skill"
        create(self.args)
        release, package = self.package()
        # Build a test-only archive from the author's installed upstream tool.
        # Neither the Builder nor the recipient installer distributes its bytes.
        source = tools.maker()
        archive = BytesIO()
        with tarfile.open(fileobj=archive, mode="w:gz") as tar:
            for name in (tools.INSTALL, "utils/skill_project_toolkit.py"):
                tar.add(source / name, arcname="package/" + name)
        data = archive.getvalue()
        tools._archive.cache_clear()
        self.addCleanup(tools._archive.cache_clear)
        def download(url, timeout):
            self.assertEqual(url, self.env["ATS_WEB_ORIGIN"] + "/downloads/awesome-skill-maker/" + tools.ASSET)
            result = BytesIO(data)
            result.url = url
            return result
        with mock.patch.object(tools, "maker", return_value=None), mock.patch.object(tools, "SIZE", len(data)), \
                mock.patch.object(tools, "urlopen", side_effect=download) as transport:
            with self.assertRaisesRegex(ValueError, "installer checksum"), mock.patch.object(setup, "call") as api:
                setup.install(release, ticket={"code": "private"}, source=package)
            api.assert_not_called()
            self.assertFalse((self.skills / self.args.name).exists())
            self.assertFalse(list(self.home.glob("apps/*/active.json")))
            transport.reset_mock()
            with mock.patch.object(tools, "DIGEST", sha(data)):
                first = setup.install(release, source=package)
                self.assertEqual(setup.install(release, source=package), first)
                self.assertEqual(transport.call_count, 1)
        self.assertEqual(list(self.skills.iterdir()), [self.skills / self.args.name])
        script = self.skills / self.args.name / "app/scripts/measure_text_length.py"
        result = subprocess.check_output([sys.executable, "-I", script], input="blue sky", text=True)
        self.assertEqual(json.loads(result), {"characters":8, "words":2})

    def test_denied_registration_precedes_redemption(self):
        self.args.components = "skill"
        create(self.args)
        release, package = self.package()
        with mock.patch.object(Path, "symlink_to", side_effect=PermissionError(13, "Denied")), \
                mock.patch.object(setup, "call") as api:
            with self.assertRaisesRegex(ValueError, "Cannot register"):
                setup.install(release, ticket={"code":"private"}, source=package)
        api.assert_not_called()
        self.assertFalse(list(self.skills.iterdir()))
        self.assertFalse(list(self.home.glob("apps/*/active.json")))
        self.assertTrue(setup.install(release, source=package)["skill"]["installed"])

    def test_table_bindings_share_the_column_projection_and_prevent_sql_interpolation(self):
        self.args.components = "skill"
        self.args.asset = ["stock=demo/tables/stock"]
        self.args.columns = ["stock=id,stock"]
        contract = {"type":"table","asset_path":"demo/tables/stock","invocation":{"kind":"sql"},
                    "description":"Warehouses", "columns":[{"name":k,"type":"integer"} for k in ("id","stock","price")]}
        with mock.patch.object(bindings, "request", return_value=contract):
            create(self.args)
            m = read(self.app / "agent-app.json")
            self.assertTrue((self.app / "skill/app/scripts/invoke_app_operation.py").is_file())
            sql = read(self.app / "skill/app/assets.json")["stock"]["query"]
            self.assertEqual(sql, 'SELECT "id", "stock" FROM "demo/tables/stock" ORDER BY "id" LIMIT 50')
            m["components"].append("page")
            bindings.sync(self.app, m)
            self.assertIn(json.dumps(sql), (self.app / "page/src/app.assets.ts").read_text())
            self.assertNotIn("price", (self.app / "page/src/app.assets.ts").read_text())
            for fields in (["unknown"], ["id", "id"], ["*"], ["id; DELETE"], ["__proto__"], []):
                m["columns"]["stock"] = fields
                with self.assertRaises(ValueError):
                    bindings.sync(self.app, m)
            m["columns"]["stock"] = ["id"]
            with self.assertRaisesRegex(ValueError, "sync"):
                bindings.verify(self.app, m)
            m["assets"]["stock"] = 'demo/tables/"stock'
            with self.assertRaises(ValueError):
                bindings.sync(self.app, m)

    def test_inventory_projection_migration_preflight_and_local_isolation(self):
        self.args.components = "local"
        create(self.args)
        path = self.app / "local"
        for folder in ("queries", "jobs", "migrations"):
            for file in (path / folder).iterdir():
                file.unlink()
        def put(file, obj):
            (path / file).write_text(json.dumps(obj))
        def operation(mode, callers, **params):
            return {"description": "Inventory operation", "callers": callers, "mode": mode, "params": params}
        config = {"schemaVersion":1, "version":"1.0.0", "description":"Inventory", "operations":{
            "receive": operation("write", ["skill"], sku="text", qty="integer"),
            "stock": operation("read", ["page", "skill"]),
            "count_stock": operation("write", ["job"])}}
        put("app.json", config)
        (path / "migrations/001_init.sql").write_text(
            "CREATE TABLE incoming(sku TEXT, qty INTEGER CHECK(qty>0));"
            "CREATE TABLE inventory(sku TEXT PRIMARY KEY, total INTEGER);")
        (path / "queries/receive.sql").write_text("INSERT INTO incoming VALUES(:sku,:qty)")
        (path / "queries/stock.sql").write_text("SELECT sku,total FROM inventory ORDER BY sku")
        (path / "queries/count_stock.sql").write_text(
            "INSERT OR REPLACE INTO inventory SELECT sku,SUM(qty) FROM incoming GROUP BY sku")
        put("jobs/on_receive.json", {"operation":"count_stock", "after":"receive","params":{}})
        put("jobs/audit.json", {"operation":"count_stock", "everySeconds":120,"params":{}})
        put("../tests/local.json", [{"name":"Concurrent stock views","steps":[
            {"operation":"receive","params":{"sku":"A","qty":2},"expect":{"changes":1}},
            {"operation":"stock","caller":"page","params":{},"expect":{"rows":[{"sku":"A","total":2}]}},
            {"operation":"receive","params":{"sku":"A","qty":4}},
            {"job":"audit","expect":{"jobs":{"audit":{"runs":1},"on_receive":{"runs":2}}}},
            {"operation":"stock","params":{},"expect":{"rows":[{"sku":"A","total":6}]}}]}])
        self.assertEqual(check(self.app)["scenarios"], 1)
        original, artifact = self.package()
        base = Path(setup.install(original, source=artifact)["artifact"]).parents[1]
        with closing(sqlite3.connect(base / "data/local.sqlite3")) as conn, conn:
            conn.executemany("INSERT INTO incoming VALUES('private',?)", [(2,), (1,)])
        # This index succeeds in the empty build database but would fail for
        # existing data. A recipient must not get a dangling hosted Page.
        (path / "migrations/002_unique.sql").write_text("CREATE UNIQUE INDEX only_one ON incoming(sku)")
        put("../tests/local.json", [{"name":"Empty inventory","steps":[
            {"operation":"stock","params":{},"expect":{"rows":[]}}]}])
        app = read(self.app / "agent-app.json")
        put("../agent-app.json", app | {"version":"0.1.1"})
        put("app.json", config | {"version":"1.1.0"})
        upgrade, folder = self.package()
        with mock.patch.object(setup, "call") as call:
            with self.assertRaisesRegex(ValueError, "002_unique"):
                setup.install(upgrade, ticket={"code":"example"}, source=folder)
            call.assert_not_called()
        self.assertEqual(read(base / "active.json")["id"],original["id"])
        different = setup.install(original | {"userId":"other"}, source=artifact)
        other = Path(different["artifact"]).parents[1]
        self.assertNotEqual(other, base)
        with closing(sqlite3.connect(other / "data/local.sqlite3")) as conn, conn:
            self.assertEqual(conn.execute("SELECT * FROM incoming").fetchall(), [])
        with closing(sqlite3.connect(base / "data/local.sqlite3")) as conn, conn:
            self.assertEqual(conn.execute("SELECT count(*) FROM incoming").fetchone(), (2,))

    def test_components_and_versions(self):
        create(self.args)
        self.assertEqual(check(self.app)["checked"], ["skill", "local"])
        release, out = self.package()
        target = self.skills / self.args.name
        target.mkdir(parents=True)
        with self.assertRaisesRegex(ValueError, "another installation"):
            setup.install(release, source=out)
        self.assertFalse(target.is_symlink())
        target.rmdir()
        bad = read(out / "manifest.json")
        self.assertEqual({f.name for f in out.iterdir()}, {"skill.tgz", "local.json", "manifest.json"})
        bad["components"]["local"]["protocol"] = 3
        with self.assertRaisesRegex(ValueError, "protocol"):
            setup.install(release_fields(bad), source=out)
        self.assertFalse(target.exists())
        with self.assertRaisesRegex(ValueError, "digest"):
            setup.install(release | {"digest": "0" * 64}, source=out)
        first = setup.install(release, source=out)
        self.assertEqual(first["local"]["host"], "shared")
        self.assertEqual(setup.install(release, source=out), first)
        self.assertTrue(target.is_symlink())
        entry = target / "SKILL.md"
        initial = entry.read_bytes()
        with mock.patch.object(setup, "TARGETS", self.trusted):
            self.assertEqual(setup.install(release, source=out), first)
        with mock.patch.object(setup, "TARGETS", self.root / "unrelated"):
            with self.assertRaisesRegex(ValueError, "registered elsewhere"):
                setup.install(release, source=out)

        for f in ("agent-app.json", "skill/skill-project.json", "local/app.json"):
            file = self.app / f
            file.write_text(file.read_text().replace("0.1.0", "0.1.1"))
        (self.app / "skill/SKILL.md").write_bytes(initial + b"\nNew revision.\n")
        data = Path(first["artifact"]).parents[1] / "data"
        schedule = data.parent / "schedule.json"
        schedule.write_text(json.dumps({"releaseId":first["id"], "enabled":True}))
        self.assertEqual(setup.install(release, source=out), first)
        self.assertTrue(read(schedule)["enabled"])
        with closing(sqlite3.connect(data / "local.sqlite3")) as db, db:
            db.execute("INSERT INTO notes(note) VALUES ('private record')")
        (self.app / "local/migrations/002_tags.sql").write_text("ALTER TABLE notes ADD COLUMN tag TEXT")
        update, stage = self.package()
        self.assertNotIn(b"private record", (stage / "local.json").read_bytes())
        second = setup.install(update, source=stage)
        self.assertFalse(read(schedule)["enabled"])
        self.assertIn(b"New revision", entry.read_bytes())
        self.assertEqual(len(list(data.glob("before-*.sqlite3"))), 1)
        with closing(sqlite3.connect(data / "local.sqlite3")) as db, db:
            self.assertEqual(db.execute("SELECT note,tag FROM notes").fetchall(), [("private record",None)])
        self.assertEqual(self.command("rollback", second["id"])["id"], first["id"])
        self.assertFalse(read(schedule)["enabled"])
        self.assertEqual(entry.read_bytes(), initial)
        self.assertEqual(setup.install(release, source=out), first)
        binary = Path(second["artifact"]) / "local.json"
        binary.write_bytes(b"altered")
        with self.assertRaisesRegex(ValueError, "checksum"):
            setup.install(update, source=stage)
        self.assertEqual(entry.read_bytes(), initial)
        self.assertEqual(read(data.parent / "active.json")["id"], first["id"])

    def test_unsafe_artifacts_and_failing_scenarios(self):
        self.args.components = "local"
        create(self.args)
        local = self.app / "local"
        file = local / "queries/recent.sql"
        query = file.read_text()
        file.write_text("SELECT * FROM __runs")
        with self.assertRaisesRegex(ValueError, "recent"):
            check(self.app)
        file.write_text(query.replace("LIMIT 50", "LIMIT 0"))
        with self.assertRaisesRegex(ValueError, "step 3"):
            check(self.app)
        file.unlink()
        file.symlink_to(self.app / "agent-app.json")
        with self.assertRaisesRegex(ValueError, "Invalid extension input"):
            check(self.app)

    def test_legacy_worker_remains_manageable(self):
        # Previously installed services can still be controlled. New releases
        # never compile or distribute this binary.
        out = self.root / "legacy"
        out.mkdir()
        file = out / "daemon"
        subprocess.run(["rustc","--edition=2021",ROOT / "tests/legacy_worker.rs","-o",file],check=True,
                       env={**os.environ,"CARGO_PKG_VERSION":"0.1.0"})
        part = {"platform":platform_name(), "size":file.stat().st_size, "protocol":1,
                "version":"0.1.0","sha256":sha(file.read_bytes())}
        m = {"schemaVersion":1,"version":"0.1.0","name":"worker-test","components":{"daemon":part}}
        with self.assertRaisesRegex(ValueError,"other-cpu"):
            setup.install(release_fields(m|{"components":{"daemon":part|{"platform":"other-cpu"}}}),source=out)
        first = setup.install(release_fields(m),source=out)
        worker = self.command("start", first["id"])
        try:
            self.assertEqual(self.command("start", first["id"])["pid"], worker["pid"])
            self.assertEqual(self.command("measure", first["id"], "七 里"), {"words": 2, "characters": 3})
            with self.assertRaisesRegex(ValueError, "Stop"):
                setup.install(release_fields(m), source=out)
        finally:
            self.command("stop", first["id"])
        self.assertEqual(self.command("status", first["id"])["daemon"]["state"], "stopped")


if __name__ == "__main__":
    main()
