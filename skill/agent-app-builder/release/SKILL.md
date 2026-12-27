# Publish an Agent App

Use a clean, reviewed Git commit. Check in the generated lockfiles. The installed [awesome-skill-maker](https://github.com/kwgjjeffrey/awesome-skill-maker/releases/latest) builds the Skill. Only release compiled Page files, an allowlisted Skill package and the selected platform's Rust executable. Never embed secrets in the Page, archive, previews or worker.

```sh
builder="$HOME/.agents/skills/agent-app-builder/project/scripts/manage_agent_app.py"
python3 "$builder" check ./word-count
python3 "$builder" build ./word-count
python3 "$builder" publish ./word-count
python3 "$builder" list
```

`build` writes `.agent-app/releases/<version>`. `publish` binds the exact Page build and publishes to the authenticated user's private Agent Apps directory. The ordinary Page compiler keeps a separate private version-bound Page source snapshot for authorized forks. Publishing does not activate native code. In a trusted local terminal use `publish --install` to register the Skill and prepare the worker, or `activate ./word-count` after publication. Verify against the installed files with `status`. Only start a worker when authorized.

Before changing a release, increment the app version. Increment the Skill version if repackaging from a new commit, and the Daemon version for binary changes. Preserve the original project and component names. Update Cargo.lock for Rust version changes. Check the passed inputs and observed Agent results after installation.

Share only on request. The top bar's Share action and `python3 "$builder" share <release-id>` issue an installation instruction pinned to the current release. Anyone with the instruction and a workspace account can install the packaged tools under their own permissions. Hand the instruction to the user privately. `python3 "$builder" revoke <release-id>` disables all outstanding invitations for this version. Existing installations continue to work.
