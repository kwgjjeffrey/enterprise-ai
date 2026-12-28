# Publish an Agent App

Run `check` before committing. Review the app repository and lockfiles. Use the installed [awesome-skill-maker](https://github.com/kwgjjeffrey/awesome-skill-maker/releases/latest) for the Skill. Build from a clean Git commit.

```sh
builder="$HOME/.agents/skills/agent-app-builder/project/scripts/manage_agent_app.py"
python3 "$builder" check ./field-notes
python3 "$builder" build ./field-notes
python3 "$builder" publish ./field-notes
python3 "$builder" list
```

`build` writes an immutable manifest and selected components under `.agent-app/releases/<version>`. The only distributable parts are compiled Page files, the allowlisted Skill archive and `local.json` with schema migrations, named SQL and job declarations. The local bundle is limited to 512 KiB. Keep credentials, private values, live databases, job state and host binaries out of all three parts. The workspace stores a separate private, version-bound Page source snapshot for authorized forks.

`publish` makes the version available in the author's private directory. A sandboxed assistant can publish from the artifacts directory. On a trusted local device use `activate ./field-notes` or combine the steps with `publish ./field-notes --install`. Check `status`, the installed Skill and the Page's actual state using [Setup](../setup/SKILL.md). Leave interval jobs off unless requested. Check unaffected Pages still work with the connector.

For updates preserve app and Skill names. Increase the app version for each new source commit. Increase the Skill version when repackaging and the local component version for changed declarations. Append migrations. Repeat installation of a release must preserve records and the current schedule choice.

On request, use Share or `python3 "$builder" share "$release_id"`. Hand the pinned instruction to the user privately. It authorizes installation with the recipient's own workspace permissions. Use `python3 "$builder" revoke "$release_id"` to invalidate every outstanding invitation for that version. Existing installations continue to work. To migrate a legacy standalone worker, create a reviewed local extension and publish a new version. Never embed a service binary in the Skill.
