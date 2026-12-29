"""Pack declarations only. Both validation and activation use the shared SQLite engine."""
import json
import os
from pathlib import Path
import re
import subprocess

from utils.app_files import VERSION, command, read, require, sha
from utils.platform_client import PLATFORM

MAX_BYTES = 512 * 1024
REQUIRED_HOST = (0, 2, 29)
PROTOCOL = 1


def engine():
    runtime = Path(os.environ.get("RECRUITMENT_HOME", Path.home() / ".local/share/recruitment-superpower"))
    binary = runtime / "current/skill/local-runtime/bin/ats-daemon"
    if not binary.is_file():
        binary = PLATFORM / "local-runtime/bin/ats-daemon"
    reason = ("This app needs local extension protocol 1. Upgrade the shared Recruitment Superpower "
              "connector to runtime 0.2.29 or later first. No app-specific daemon is required.")
    require(binary.is_file(), reason)
    version = command([binary, "--version"])
    match = re.fullmatch(r"recruitment-daemon (\d+)\.(\d+)\.(\d+)", version)
    require(match and tuple(map(int, match.groups())) >= REQUIRED_HOST, f"Detected {version}. " + reason)
    return binary


def run_engine(**request):
    result = subprocess.run([engine(), "--local-extension"], input=json.dumps(request, ensure_ascii=False),
                            text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=40)
    if result.returncode:
        raise ValueError("Shared runtime: " + result.stderr.strip()[:1200])
    data = json.loads(result.stdout)
    require(data.get("protocol") == PROTOCOL, "The connector does not support this local extension.")
    return data


def prepare(key, release_id, rollback, dry_run=False):
    result = run_engine(action="prepare", key=key, releaseId=release_id, rollback=rollback, dryRun=dry_run)
    require(result.get("prepared"), "Local migration failed.")


def source_bundle(root, committed=False):
    folder = root / "local"
    require(folder.is_dir() and not folder.is_symlink(), "Missing local extension source.")
    tracked = set(command(["git", "ls-files", "-z", "--", "local"], root).split("\0")) if committed else None

    def regular(file):
        require(file.is_file() and not file.is_symlink() and file.stat().st_size <= MAX_BYTES
                and file.resolve() == folder.resolve() / file.relative_to(folder), "Invalid extension input: " + file.name)
        require(tracked is None or file.relative_to(root).as_posix() in tracked, "Commit " + file.name + " before building.")
        return file

    def files(name, suffix):
        directory = folder / name
        if not directory.exists() and name == "jobs":
            return []
        require(directory.is_dir() and not directory.is_symlink(), "Missing local/" + name)
        result = []
        for file in sorted(directory.iterdir()):
            if file.name in ("AGENTS.md", "README.md", ".DS_Store"):
                continue
            require(file.suffix == suffix, "Unexpected extension input: " + file.name)
            result.append(regular(file))
        return result

    bundle = read(regular(folder / "app.json"))
    require(isinstance(bundle, dict) and set(bundle) == {"schemaVersion", "version", "description", "operations"},
            "Use schemaVersion, version, description and operations in local/app.json.")
    require(isinstance(bundle["version"], str) and VERSION.fullmatch(bundle["version"]), "Set the local version.")
    require(isinstance(bundle["operations"], dict), "Declare named local operations.")
    queries = {f.stem: f for f in files("queries", ".sql")}
    require(set(bundle["operations"]) == set(queries),
            "Each operation needs one matching SQL file. Check: " + ", ".join(sorted(set(bundle["operations"]) ^ set(queries))))
    for key, op in sorted(bundle["operations"].items()):
        require(isinstance(op, dict) and "sql" not in op, "Keep SQL in local/queries/" + key + ".sql only.")
        op["sql"] = queries[key].read_text(encoding="utf-8")
    bundle["migrations"] = [{"name": f.stem, "sql": f.read_text(encoding="utf-8")} for f in files("migrations", ".sql")]
    bundle["jobs"] = {f.stem: read(f) for f in files("jobs", ".json")}
    return bundle


def check_bundle(bundle, calls=None):
    return run_engine(action="check", bundle=bundle, calls=calls or [])


def check_scenarios(root, bundle):
    def matches(expected, actual):
        # Rows have stable cardinality and ordering. Check only the named fields
        # so a generated timestamp need not be fixed in an example.
        if isinstance(expected, dict):
            return isinstance(actual, dict) and all(k in actual and matches(v, actual[k]) for k, v in expected.items())
        if isinstance(expected, list):
            return isinstance(actual, list) and len(expected) == len(actual) and all(
                matches(x, y) for x, y in zip(expected, actual))
        return type(expected) is type(actual) and expected == actual

    tests = root / "tests/local.json"
    if not tests.exists():
        check_bundle(bundle)
        return 0
    scenarios = read(tests)
    require(isinstance(scenarios, list) and scenarios, "Use a list of local scenarios.")
    for scenario in scenarios:
        name, steps = scenario["name"], scenario["steps"]
        require(isinstance(steps, list) and steps, "Add steps to " + name)
        calls = [{k: v for k, v in step.items() if k != "expect"} for step in steps]
        results = check_bundle(bundle, calls)["results"]
        require(len(results) == len(steps), "Incomplete scenario: " + name)
        for index, (step, response) in enumerate(zip(steps, results)):
            expected = step.get("expect", {})
            require(isinstance(expected, dict) and matches(expected, response),
                    f"Scenario {name}, step {index+1} did not match its expected result.")
    return len(scenarios)


def preview(bundle):
    lines = [bundle["description"], "", "Operations"]
    for key, op in sorted(bundle["operations"].items()):
        lines.append(f"{key} · {op['mode']} · {', '.join(op['callers'])} — {op['description']}")
    if bundle["jobs"]:
        lines.extend(["", "Jobs"])
        for name, job in sorted(bundle["jobs"].items()):
            trigger = "after " + job["after"] if "after" in job else f"every {job['everySeconds']}s when enabled"
            lines.append(f"{name} · {trigger} → {job['operation']}")
    result = "\n".join(lines)
    require(len(result.encode()) <= 8192, "Shorten local operation descriptions for the 8 KiB package preview.")
    return result


def package(root, stage):
    bundle = source_bundle(root, committed=True)
    check_scenarios(root, bundle)
    data = json.dumps(bundle, ensure_ascii=False, separators=(",", ":"), sort_keys=True).encode()
    require(len(data) <= MAX_BYTES, "Local extension exceeds 512 KiB.")
    (stage / "local.json").write_bytes(data)
    part = {"version": bundle["version"], "protocol": PROTOCOL, "size": len(data), "sha256": sha(data),
            "preview": preview(bundle)}
    verify(stage / "local.json", part)
    return part


def verify(file, part):
    bundle = read(file)
    check_bundle(bundle)
    require(part["version"] == bundle["version"] and part["preview"] == preview(bundle),
            "The extension differs from its published preview.")
