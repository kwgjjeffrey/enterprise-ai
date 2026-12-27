"""Scaffold the selected pieces together without a checkout or copied maker."""
import json
from pathlib import Path
import re
import shutil
import tempfile

from utils.app_files import COMPONENTS, ENTRY, NAME, require, write
from utils.platform_client import page, MAKER_URL

TEMPLATES = ENTRY / "project/templates"


def text(file, value):
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_text(value.strip() + "\n", encoding="utf-8")


def new_skill(root, name, repository):
    # These tiny entrypoints only resolve the external lifecycle tool. This
    # project does not carry an embedded version of awesome-skill-maker.
    for file in ("setup/scripts/manage_skill_installation.py", "setup/bootstrap_skill_installation.py"):
        dest = root / file
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(ENTRY / file, dest)
    write(root / "skill-project.json", {
        "schemaVersion": 1, "name": name, "repository": repository, "version": "0.1.0",
        "artifactPaths": ["SKILL.md", "skill-project.json", "measure", "setup", "release"],
    })
    text(root / "SKILL.md", f"""---
name: {name}
description: Count words and Unicode characters in a passage locally.
---

For text measurement, use [Measure](measure/SKILL.md). The tool reads standard input and returns counts.
For installation and version checks, see [Setup](setup/SKILL.md). For packaging, see [Release](release/SKILL.md).""")
    text(root / "measure/SKILL.md", """# Measure text

To measure a passage, pass the exact text on standard input. Report the returned counts. Words are separated by whitespace. The tool writes no files and sends no requests.

From this module run `printf '%s' 'blue sky' | python3 scripts/measure_text_length.py` for an example with eight characters and two words.""")
    (root / "measure/scripts").mkdir()
    shutil.copyfile(TEMPLATES / "measure_text_length.py", root / "measure/scripts/measure_text_length.py")
    text(root / "setup/SKILL.md", f"""# Installation

Use the Agent App's installation instruction to keep the components at matching versions.
For a standalone archive use [awesome-skill-maker]({MAKER_URL}) and its verified installation flow.
Check a registered target with python3 scripts/manage_skill_installation.py check --target <target>. Do not replace an unmanaged directory.""")
    text(root / "release/SKILL.md", f"""# Release

Set the Skill version, commit the reviewed source and build the enclosing app with Agent App Builder.
For a standalone package use the installed [awesome-skill-maker]({MAKER_URL}) release/scripts/build_skill_artifact.py --repo <skill-directory>.
Check the manifest digest, install into a temporary target and exercise the packaged entry.""")
    for module in ("", "setup", "release", "measure"):
        text(root / module / "AGENTS.md", "Use the installed awesome-skill-maker. Keep external state out of artifacts. Verify packaged commands in isolation.")


def new_runtime(root, name):
    text(root / "Cargo.toml", f"""[package]
name = "{name}-worker"
version = "0.1.0"
edition = "2021"
publish = false

[workspace]
""")
    text(root / "Cargo.lock", f"""version = 3

[[package]]
name = "{name}-worker"
version = "0.1.0"
""")
    text(root / "README.md", """Count passages in a resident worker. Only the local account can connect through its private socket.
Run the Builder's start, status and stop commands to manage this service. An idle session keeps its task count until stopped.
The example measure command takes one line and returns word and character counts. No network ports are opened.""")
    (root / "src").mkdir()
    shutil.copyfile(TEMPLATES / "daemon/main.rs", root / "src/main.rs")


def create(args):
    name = args.name
    title = (args.title or name).strip()
    require(NAME.fullmatch(name) and len(name) <= 58, "Use a short lowercase name with optional hyphens.")
    require(title and title.isprintable() and len(title.encode()) <= 256, "Use a short, single-line title.")
    parts = args.components.split(",")
    require(set(parts) <= set(COMPONENTS) and len(set(parts)) == len(parts), "Choose any of page,skill,daemon once each.")
    require(not args.fork or "page" in parts, "A page is required to use --fork.")
    repository = args.repository or "local/" + name
    require(re.fullmatch(r"[A-Za-z0-9_-][A-Za-z0-9_.-]*/[A-Za-z0-9_-][A-Za-z0-9_.-]*", repository), "Use owner/repository.")
    dest = args.directory.absolute()
    require(not dest.exists() and not dest.is_symlink(), "Choose a new directory.")
    dest.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=dest.parent, prefix="app-build-") as tmp:
        root = Path(tmp) / name
        root.mkdir()
        write(root / "agent-app.json", {"schemaVersion": 1, "name": name, "title": title, "version": "0.1.0",
                                      "components": [v for v in COMPONENTS if v in parts]})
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
                for src in (TEMPLATES / "page").iterdir():
                    text(root / "page/src" / src.name, src.read_text().replace("__TITLE__", json.dumps(title)))
        if "skill" in parts:
            new_skill(root / "skill", name, repository)
        if "daemon" in parts:
            new_runtime(root / "local-runtime", name)
        text(root / "AGENTS.md", f"""# Agent App

Keep agent-app.json, page/, skill/ and local-runtime/ together as applicable. Edit the example to implement the requested use case.
Keep one schema, accept and provide path for the page. Use [awesome-skill-maker]({MAKER_URL}) for Skill changes.
Commit reviewed inputs including lockfiles, never live state. Increment the app version and changed component versions before publishing an update.""")
        root.rename(dest)
    return {"directory": str(dest), "components": parts, "next": "Customize and check the components. Commit reviewed sources before build."}
