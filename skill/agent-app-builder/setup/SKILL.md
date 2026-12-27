# Install a shared version

Use the recipient's local agent with access to its own Skill directory. Use the configured workspace account. A restricted in-app assistant cannot write to another agent's configuration.

Read the trusted workspace origin and digest in the instruction. Use the same origin for the workspace connector. On a fresh machine use the workspace's `/api/agent-apps/builder/install.txt`. For a Skill component, resolve the installed [awesome-skill-maker](https://github.com/kwgjjeffrey/awesome-skill-maker/releases/latest). If needed, use its verified latest release installer. Never import installation code from the shared app.

```sh
builder="$HOME/.agents/skills/agent-app-builder/project/scripts/manage_agent_app.py"
python3 "$builder" inspect "$code" --origin "$origin" --digest "$digest"
python3 "$builder" install "$code" --origin "$origin" --digest "$digest"
python3 "$builder" status "$release_id"
```

Use the actual values from the instruction. Check the publisher, platform, permissions, version, purpose and digest. A checksum verifies identity with the shared package, not trust in its author. Only install components from a trusted publisher. Do not log or forward the invitation. Repeating an installation is supported. Report the Page URL and registered components. A local service is stopped by default.

The installation uses `~/.agents/skills` or `AGENT_SKILLS_DIR`, and `~/.local/share/agent-apps` or `AGENT_APPS_HOME` for versioned packages, receipts and isolated state. Never overwrite an unrelated Skill. Use these commands with a release ID or unambiguous name.

```sh
python3 "$builder" start "$release_id"
python3 "$builder" status "$release_id"
python3 "$builder" stop "$release_id"
python3 "$builder" rollback "$release_id"
```

Start only with permission. Stop before changing versions. Rollback restores the previous local components and reports that release's Page URL when available. It leaves state and published pages intact. Recheck the registered target and service. Source stays with the developer. A service is ordinary local executable code and has the user's OS privileges.
