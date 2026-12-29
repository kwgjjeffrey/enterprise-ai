"""Scaffold the selected pieces together without a checkout or copied maker."""
import json
from pathlib import Path
import re
import shutil
import tempfile

from project import bindings
from utils.app_files import COMPONENTS, ENTRY, NAME, require, write
from utils.platform_client import page, MAKER_URL

TEMPLATES = ENTRY / "project/templates"


def text(file, value):
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_text(value.strip() + "\n", encoding="utf-8")


def new_skill(root, name, repository, m, metadata):
    # These tiny entrypoints only resolve the external lifecycle tool. This
    # project does not carry an embedded version of awesome-skill-maker.
    for file in ("setup/scripts/manage_skill_installation.py", "setup/bootstrap_skill_installation.py"):
        dest = root / file
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(ENTRY / file, dest)
    write(root / "skill-project.json", {
        "schemaVersion": 1, "name": name, "repository": repository, "version": "0.1.0",
        "artifactPaths": ["SKILL.md", "skill-project.json", "app", "setup", "release"],
    })
    actions = [key for key in ("page", "local") if key in m["components"]]
    if metadata:
        actions.append("api")
    if "local" in actions:
        description = "Save and search private notes on this device and review daily counts."
    elif metadata:
        description = "Use the registered " + name + " workspace functions."
    elif "page" in actions:
        description = "Inspect and operate the " + name + " Page."
    else:
        description = "Count words and Unicode characters in a passage locally."
    text(root / "SKILL.md", f"""---
name: {name}
description: {description}
---

Use [App](app/SKILL.md) for the available operations.
For installation and version checks, see [Setup](setup/SKILL.md). For packaging, see [Release](release/SKILL.md).""")
    lines = ["# " + name, description]
    if actions:
        lines.append("Run from this module with the registered Superpower connector. Use a direct API or local operation for data. Only use page for visible Page state and controls.")
        if metadata:
            lines.append("Find the current aliases in assets.json. Use `python3 scripts/invoke_app_operation.py api ALIAS --params '{}'` with the function's declared inputs. Inspect its contract before a write. For table aliases, supply an optional one-based page number. Each page contains up to 50 rows.")
        if "local" in actions:
            lines.extend([
                """To save a requested note run `python3 scripts/invoke_app_operation.py local save --params '{"note":"Review the draft"}'`. This writes on this device only. Verify its returned ID.""",
                """Search with `python3 scripts/invoke_app_operation.py local recent --params '{"q":"draft"}'` (empty q lists the latest 50). Use `python3 scripts/invoke_app_operation.py local summary` for daily counts.""",
            ])
        if "page" in actions:
            lines.append("""Inspect the installed Page with `python3 scripts/invoke_app_operation.py page`. Pass a JSON field patch with --params to change it. Read the returned params and state to confirm the visible result. If multiple standalone Pages are open, list them with `python3 scripts/invoke_app_operation.py instances` and use `page --instance ID` for the intended copy.""")
    else:
        lines.append("Pass the exact text on standard input. Words are separated by whitespace. No files or network are used.")
        lines.append("Run `printf '%s' 'blue sky' | python3 scripts/measure_text_length.py` to get eight characters and two words.")
        (root / "app/scripts").mkdir(parents=True)
        shutil.copyfile(TEMPLATES / "measure_text_length.py", root / "app/scripts/measure_text_length.py")
    text(root / "app/SKILL.md", "\n\n".join(lines))
    text(root / "setup/SKILL.md", f"""# Installation

Use the Agent App's installation instruction to keep the components at matching versions.
For a standalone archive use [awesome-skill-maker]({MAKER_URL}) and its verified installation flow.
Check a registered target with python3 scripts/manage_skill_installation.py check --target <target>. Do not replace an unmanaged directory.""")
    text(root / "release/SKILL.md", f"""# Release

Set the Skill version, commit the reviewed source and build the enclosing app with Agent App Builder.
For a standalone package use the installed [awesome-skill-maker]({MAKER_URL}) release/scripts/build_skill_artifact.py --repo <skill-directory>.
Check the manifest digest, install into a temporary target and exercise the packaged entry.""")
    for module in ("", "setup", "release", "app"):
        text(root / module / "AGENTS.md", "Use the installed awesome-skill-maker. Keep external state out of artifacts. Verify packaged commands in isolation.")


def new_local(root):
    shutil.copytree(TEMPLATES / "local", root / "local")
    write(root / "tests/local.json", [{
        "name": "A Skill write appears in the Page query",
        "steps": [
            {"operation": "recent", "caller": "page", "params": {"q": ""}, "expect": {"rows": []}},
            {"operation": "save", "params": {"note": "Review plan"}, "expect": {"changes": 1, "rows": [{"id": 1, "note": "Review plan"}]}},
            {"operation": "recent", "caller": "page", "params": {"q": "plan"}, "expect": {"rows": [{"id": 1, "note": "Review plan"}]}},
            {"operation": "recent", "caller": "page", "params": {"q": "none"}, "expect": {"rows": []}},
            {"job": "hourly"},
        ],
    }])


def create(args):
    name = args.name
    title = (args.title or name).strip()
    require(NAME.fullmatch(name) and len(name) <= 58, "Use a short lowercase name with optional hyphens.")
    require(title and title.isprintable() and len(title.encode()) <= 256, "Use a short, single-line title.")
    parts = ["local" if x.strip() == "daemon" else x.strip() for x in args.components.split(",")]
    require(set(parts) <= set(COMPONENTS) and len(set(parts)) == len(parts), "Choose any of page,skill,local once each.")
    require(not args.fork or "page" in parts, "A page is required to use --fork.")
    repository = args.repository or "local/" + name
    require(re.fullmatch(r"[A-Za-z0-9_-][A-Za-z0-9_.-]*/[A-Za-z0-9_-][A-Za-z0-9_.-]*", repository), "Use owner/repository.")
    dest = args.directory.absolute()
    require(not dest.exists() and not dest.is_symlink(), "Choose a new directory.")
    dest.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=dest.parent, prefix="app-build-") as tmp:
        root = Path(tmp) / name
        root.mkdir()
        manifest = {"schemaVersion": 1, "name": name, "title": title, "version": "0.1.0",
                    "components": [v for v in COMPONENTS if v in parts],
                    "assets": bindings.assets(getattr(args, "asset", []))}
        if getattr(args, "columns", None):
            manifest["columns"] = {name: value.split(",") for name, value in bindings.assets(args.columns).items()}
        metadata = bindings.contracts(manifest)
        write(root / "agent-app.json", manifest)
        text(root / ".gitignore", """node_modules/
dist/
target/
.recruitment/
.agent-app/
__pycache__/
.env*
.private/
.DS_Store
""")
        if "page" in parts:
            if args.fork:
                page("fork", args.fork, root / "page", "--name", name)
            else:
                page("new", root / "page", "--name", name, "--title", title)
                if "local" in parts:
                    bindings.table(root, title)
                elif metadata:
                    require(any(bindings.table(root, title, alias, contract) for alias, contract in metadata.items()),
                            "Automatic tables require selected scalar columns or a read function returning records without required inputs. Create the Page, then bind custom assets with sync.")
                else:
                    for src in (TEMPLATES / "page").iterdir():
                        text(root / "page/src" / src.name, src.read_text().replace("__TITLE__", json.dumps(title)))
        if "skill" in parts:
            new_skill(root / "skill", name, repository, manifest, metadata)
        if "local" in parts:
            new_local(root)
        bindings.sync(root, manifest, metadata)
        text(root / "AGENTS.md", f"""# Agent App

Keep agent-app.json, page/, skill/ and local/ together as applicable. Run sync after editing asset bindings. Use named operations in the shared Superpower daemon. Do not add a background service. Edit the example to implement the requested use case.
Keep one schema, accept and provide path for the page. Use [awesome-skill-maker]({MAKER_URL}) for Skill changes.
Commit reviewed inputs including lockfiles, never live state. Increment the app version and changed component versions before publishing an update.""")
        root.rename(dest)
    return {"directory": str(dest), "components": parts, "next": "Customize and check the components. Commit reviewed sources before build."}
