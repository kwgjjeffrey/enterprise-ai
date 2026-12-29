"""Inspect, stage and install a pinned release without executing downloaded code."""
import base64
from contextlib import contextmanager
import fcntl
import json
import os
from pathlib import Path
import re
import shutil
import tempfile
from uuid import UUID

from setup import manage_app_service as service
from setup.resolve_skill_installer import INSTALL, installation_tool
from utils.app_files import (COMPONENTS, HOME, NAME, SHA, TARGETS, VERSION, app_key, invoke_maker,
                             platform_name, read, require, sha, verify_file, write)
from utils.platform_client import call, origin, request
from utils import extension

FILES = {"skill": "skill.tgz", "local": "local.json", "daemon": "daemon"}
RESERVED = {"awesome-skill-maker", "agent-app-builder", "recruitment-builder", "recruitment-superpower"}


def validate(r):
    m = r["manifest"]
    require(r.get("ready") and r["origin"] == origin() and r["userId"] and r["publisher"],
            "Use the connected account on the sharing workspace.")
    require(str(UUID(r["id"])) == r["id"], "Invalid release ID.")
    raw = json.dumps(m, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    require(sha(raw.encode()) == r["digest"], "Release digest mismatch.")
    parts = m["components"]
    # The older Page publisher accepts leading hyphens and underscores.
    standalone = set(parts) == {"page"} and not m.get("sourceCommit")
    slug = r"[a-z0-9_-]{1,64}" if standalone else r"[a-z0-9][a-z0-9_-]{0,63}"
    require(m["schemaVersion"] == 1 and re.fullmatch(slug, m["name"])
            and parts and set(parts) <= set(COMPONENTS) | {"daemon"} and not ("daemon" in parts and "local" in parts), "Unsupported release.")
    for key in FILES.keys() & parts.keys():
        part = parts[key]
        require(0 < part["size"] <= 32 * 1024 * 1024 and SHA.fullmatch(part["sha256"])
                and VERSION.fullmatch(part["version"]), "Invalid " + key + " release.")
    if "skill" in parts:
        name = parts["skill"]["name"]
        require(NAME.fullmatch(name) and name not in RESERVED, "Invalid or reserved Skill name.")
    if "local" in parts:
        require(parts["local"]["protocol"] == 1 and parts["local"]["size"] <= extension.MAX_BYTES, "Unsupported local extension protocol or size.")
    if "daemon" in parts:
        require(parts["daemon"]["protocol"] == 1, "Unsupported daemon protocol.")
    return app_key(r["origin"], r["userId"], r["publisher"], m["name"])


def inspect(args):
    require(args.origin.rstrip("/") == origin(), "Switch to the sharing workspace before using this instruction.")
    require(SHA.fullmatch(args.digest) and SHA.fullmatch(args.code), "Invalid share code or digest.")
    ticket = {"code": args.code, "digest": args.digest}
    r = call("inspect", ticket)
    require(r["digest"] == args.digest, "Share is for a different release.")
    validate(r)
    require("daemon" not in r["manifest"]["components"], "Request a version that uses the shared Superpower daemon.")
    return ticket, r


def index_file(r):
    name = "\0".join([r["origin"], r["userId"], r["id"]])
    return HOME / "index" / (sha(name.encode())[:24] + ".json")


def workspace_index(filename):
    runtime = Path(os.environ.get("RECRUITMENT_HOME", Path.home() / ".local/share/recruitment-superpower"))
    return runtime / "data/artifacts/.agent-app-index" / filename.name


def register(r, artifact, source=None):
    key = validate(r)
    filename = index_file(r)
    entry = {"key": key, "origin": r["origin"], "userId": r["userId"], "publisher": r["publisher"],
             "name": r["manifest"]["name"], "releaseId": r["id"], "artifact": str(artifact), "digest": r["digest"]}
    if source and os.environ.get("ATS_PAGE_BRIDGE"):
        # The chat sandbox can register only projects under its output root.
        filename = workspace_index(filename)
        require(Path(source).resolve().is_relative_to(filename.parents[1].resolve()),
                "Create in-app projects in the Agent workspace.")
    if source:
        entry["source"] = str(source)
    elif filename.exists() and read(filename).get("source"):
        return
    write(filename, entry)


@contextmanager
def locked(base):
    base.mkdir(mode=0o700, parents=True, exist_ok=True)
    require(not base.is_symlink() and base.stat().st_uid == os.getuid(), "Unsafe app directory.")
    with (base / "install.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield


def download(path, info, key, step, ticket):
    require(1 <= step <= 262144, "Unexpected chunk size.")
    with path.open("xb") as out:
        for i, offset in enumerate(range(0, info["size"], step)):
            data = call("download", ticket | {"component": key, "part": i})
            block = base64.b64decode(data["content"], validate=True)
            require(data["component"] == key and data["part"] == i
                    and len(block) == min(info["size"] - offset, step), "Incomplete component download.")
            out.write(block)


def skill_install(path, info, store, target):
    with installation_tool() as tool:
        invoke_maker(INSTALL, "install", "--archive", path / "skill.tgz",
                     "--manifest", path / "skill-release.json", "--target", target, "--store", store,
                     root=tool)
    require(target.is_symlink() and target.resolve() == (
            store / "versions" / (info["version"] + "-" + info["sha256"])).resolve(),
            "Unexpected Skill registration.")


def skill_check(path, m, tmp):
    info = m["components"]["skill"]
    meta = {k: info[k] for k in ("name", "version", "size", "sha256", "repository")}
    meta.update(schemaVersion=1, sourceCommit=m["sourceCommit"], asset=f"{info['name']}-{info['version']}.tgz")
    write(path / "skill-release.json", meta)
    # The upstream validator extracts to an isolated target without
    # running the archive's scripts or registering them with any agent.
    preview = tmp / "preview" / info["name"]
    skill_install(path, info, tmp / "validation", preview)
    shown = (preview / "SKILL.md").read_bytes()[:16384].decode("utf-8", "ignore").strip()
    require(shown == info["preview"], "Packaged Skill differs from the published preview.")


def verify(path, r):
    for key, name in FILES.items():
        if key in r["manifest"]["components"]:
            verify_file(path / name, r["manifest"]["components"][key])


def skill_target(base, part):
    # Maker pins the spelling of the registration path in its receipt. The
    # parent can be reached through a macOS alias (e.g. /tmp vs /private/tmp).
    desired = TARGETS / part["name"]
    receipt = base / "skill/receipt.json"
    if not receipt.is_file():
        return desired
    prior = Path(read(receipt)["target"])
    require(prior.is_absolute() and prior.name == desired.name and prior.parent.resolve() == desired.parent.resolve(),
            "The managed Skill is registered elsewhere.")
    return prior


def check_target(base, part):
    if not part:
        return
    target = skill_target(base, part)
    if target.exists() or target.is_symlink():
        receipt = base / "skill/receipt.json"
        require(receipt.is_file() and target.is_symlink() and target.resolve() ==
                (base / "skill" / read(receipt)["active"]).resolve(),
                "The Skill target is already owned by another installation. It was not changed.")


def check_registration(directory):
    # A writable app store does not imply permission to register a Skill.
    # Probe the actual directory before downloads or redeeming a share.
    try:
        directory.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix=".agent-app-check-", dir=directory) as probe:
            link = Path(probe) / "entry"
            link.symlink_to(".", target_is_directory=True)
            link.replace(link.with_name("active"))
    except OSError as exc:
        raise ValueError(f"Cannot register the Skill in {directory} ({exc.strerror}). "
                         "Allow writes there and retry the same command.") from None


def stage(base, r, ticket, source):
    parts = r["manifest"]["components"]
    if "local" in parts:
        extension.engine()
    if "daemon" in parts:
        require(parts["daemon"]["platform"] == platform_name(),
                "This service requires " + parts["daemon"]["platform"] + ". No components were activated.")
    versions = base / "versions"
    versions.mkdir(exist_ok=True)
    dest = versions / r["id"]
    if dest.exists():
        verify(dest, r)
        if "local" in parts:
            extension.verify(dest / "local.json", parts["local"])
        require(read(dest / "release.json")["digest"] == r["digest"], "Different local release.")
        return dest
    with tempfile.TemporaryDirectory(dir=versions) as directory:
        tmp = Path(directory)
        new = tmp / "version"
        new.mkdir(mode=0o700)
        for key, name in FILES.items():
            if key in parts:
                if source:
                    shutil.copyfile(source / name, new / name)
                else:
                    download(new / name, parts[key], key, r["chunkSize"], ticket)
        verify(new, r)
        if "local" in parts:
            extension.verify(new / "local.json", parts["local"])
        if "skill" in parts:
            skill_check(new, r["manifest"], tmp)
        if "daemon" in parts:
            (new / "daemon").chmod(0o500)
        write(new / "release.json", r)
        new.rename(dest)
    return dest


def switch_skill(base, version, old, new):
    if new:
        skill_install(version, new, base / "skill", skill_target(base, new))
    if old and not new:
        check_target(base, old)
        target = skill_target(base, old)
        if target.is_symlink():
            target.unlink()


def preflight(base, r, prior):
    new = r["manifest"]["components"].get("skill")
    old = None
    if prior:
        require(validate(prior) == base.name, "The current installation belongs to another app.")
        old = prior["manifest"]["components"].get("skill")
        require(not old or not new or old["name"] == new["name"], "Cannot rename a registered Skill on update.")
    if new or old:
        check_target(base, new or old)
        check_registration(skill_target(base, new or old).parent)
    if not prior or r["id"] != prior["id"]:
        require(service.status(base)["state"] == "stopped", "Stop the active service before switching releases.")


def activate(base, r, prior, rollback=False):
    version = base / "versions" / r["id"]
    verify(version, r)
    previous = (prior.get("previousId") if prior["id"] == r["id"] else prior["id"]) if prior else None
    old = prior["manifest"]["components"].get("skill") if prior else None
    new = r["manifest"]["components"].get("skill")
    if "local" in r["manifest"]["components"]:
        extension.prepare(base.name, r["id"], rollback)
    switch_skill(base, version, old, new)
    schedule = base / "schedule.json"
    paused = None
    try:
        # A rollback must not restore a grant from an older installation.
        # A retry of the already active release keeps its current setting.
        if (not prior or r["id"] != prior["id"]) and schedule.exists():
            paused = read(schedule)
            write(schedule, {"releaseId": r["id"], "enabled": False})
        write(base / "active.json", r | {"previousId": previous})
    except BaseException:
        if paused is not None:
            write(schedule, paused)
        switch_skill(base, base / "versions" / prior["id"] if prior else None, new, old)
        raise


def install(r, ticket=None, source=None):
    base = HOME / "apps" / validate(r)
    with locked(base):
        prior = read(base / "active.json") if (base / "active.json").exists() else None
        preflight(base, r, prior)
        dest = stage(base, r, ticket, source)
        if ticket:
            if "local" in r["manifest"]["components"] and (base / "data/local.sqlite3").exists():
                extension.prepare(base.name, r["id"], False, dry_run=True)
            result = call("install", ticket)
            require(result["id"] == r["id"] and result["digest"] == r["digest"] and result["userId"] == r["userId"],
                    "Account or release changed during setup.")
            r.update({k: result[k] for k in ("url", "assetPath") if k in result})
        write(dest / "release.json", r)
        register(r, dest)
        activate(base, r, prior)
        return describe(base, r)


def describe(base, r):
    parts = r["manifest"]["components"]
    state = {"id": r["id"], "name": r["manifest"]["name"], "version": r["manifest"]["version"],
             "publisher": r["publisher"], "components": r["componentVersions"], "artifact": str(base / "versions" / r["id"])}
    if "url" in r:
        state.update(url=r["url"])
    if "skill" in parts:
        check_target(base, parts["skill"])
        target = skill_target(base, parts["skill"])
        state.update(skill={"target": str(target), "installed": target.is_symlink() and target.is_dir()})
    if "local" in parts:
        state.update(local={"host": "shared", "assetPrefix": "local/" + r["publisher"] + "/" + r["manifest"]["name"]})
    if "daemon" in parts:
        state.update(daemon=service.status(base))
    return state


def local(args):
    matches = []
    for file in (HOME / "index").glob("*.json"):
        entry = read(file)
        if entry["origin"] == origin() and args.app in (entry["name"], entry["releaseId"]):
            matches.append(entry)
    require(matches and len(set(row["key"] for row in matches)) == 1,
            "Specify one local app by its exact release ID. No unique installation found.")
    entry = matches[-1]
    key = app_key(entry["origin"], entry["userId"], entry["publisher"], entry["name"])
    base = HOME / "apps" / key
    # The daemon takes a shared lease around each operation. The release ID
    # guards against an update between this lookup and the actual invocation.
    if (base / "active.json").is_file() and args.action != "rollback":
        r = read(base / "active.json")
        require(validate(r) == key, "Invalid active app.")
        if "local" in r["manifest"]["components"]:
            require(args.action == "status" or args.app in (r["id"], r["manifest"]["name"]), "This version is not active.")
            prefix = "local/" + r["publisher"] + "/" + r["manifest"]["name"]
            action = {"asset_path": prefix, "release_id": r["id"]}
            if args.action == "call":
                require(args.operation.isidentifier() and isinstance(args.params, dict), "Supply an operation name and JSON object.")
                return request(action | {"operation": "action.function", "asset_path": prefix + "/" + args.operation,
                                         "params": args.params})["data"]
            require(args.action in ("start","stop","status","run-job"), "Use call or run-job with this app.")
            info = request(action | {"operation":"extension.manage","command":args.action,"job":getattr(args,"job",None)})["data"]
            return describe(base, r) | {"local":info,"installed":True}
    with locked(base):
        if not (base / "active.json").is_file():
            require(args.action == "status", "Install this app first.")
            return entry | {"installed": False}
        r = read(base / "active.json")
        require(validate(r) == key, "Invalid active app.")
        if args.action == "status":
            return read(index_file(r)) | describe(base, r) | {"installed": True}
        require(args.app in (r["id"], r["manifest"]["name"]), "This version is not active.")
        if args.action == "rollback":
            previous = r.get("previousId")
            require(previous and str(UUID(previous)) == previous, "No previous release to restore.")
            prev = read(base / "versions" / previous / "release.json")
            require(validate(prev) == key and prev["id"] == previous, "Invalid prior release.")
            preflight(base, prev, r)
            activate(base, prev, r, rollback=True)
            return describe(base, prev)
        if args.action == "start":
            return service.start(base, r)
        if args.action == "stop":
            return service.stop(base)
        require(args.action == "measure" and service.status(base)["state"] == "running", "Start the example worker first.")
        return service.exchange(base, read(base / "process.json"), "measure " + args.text)
