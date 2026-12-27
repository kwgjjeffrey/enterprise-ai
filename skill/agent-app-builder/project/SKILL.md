# Create a project

Use Python 3.9+ and Git. For Pages use Node/npm and the installed workspace connector. For a Daemon use Rust with Cargo. For Skill changes use the installed [awesome-skill-maker](https://github.com/kwgjjeffrey/awesome-skill-maker/releases/latest) authoring modules. Set `AWESOME_SKILL_MAKER_DIR` only if the installation is outside the standard Codex or Agents skills directories.

Choose a new directory in the user's workspace. In the built-in assistant use a subdirectory of the current artifacts directory. Keep the app in its own repository so the commit and release inputs are clear. Specify the requested subset of `page,skill,daemon`. Only `page` is selected by default.

```sh
builder="$HOME/.agents/skills/agent-app-builder/project/scripts/manage_agent_app.py"
python3 "$builder" new ./word-count --name word-count --title "Word count" --components page,skill,daemon
python3 "$builder" check ./word-count
```

To derive an app add `--fork users/you/pages/original` or an authorized built-in page asset to `new`. Use a new name. Keep the original unchanged. An installed shared page contains compiled files only. Forking requires access to source.

- `agent-app.json` owns the stable app name, title, version and selected components. Replace the text measurement example with the requested behavior.
- `page/` contains the portable Page. Read `builder/page/SKILL.md` and `builder/page/semantics.md` in the registered connector. Keep one schema and state for humans and agents. Route controls through `context.accept` and expose results with `usePageQuery` or `context.provide`. Exercise both paths with the published build. Use registered APIs with the viewer's permissions.
- `skill/` is an independent maker project. Keep one root entry and route to modules. Set `--repository owner/repository` for a hosted source. Keep the artifact whitelist narrow.
- `local-runtime/` contains one Rust binary and a locked dependency graph. Describe its purpose, privileges and state in README.md. Keep the private socket protocol in the example and replace the task. Each connection accepts one bounded line with the session token, a space and a command. Preserve `status` and `stop`. Never log the session token. The process can run for the user session until stopped. It does not register at login.

Review files and commit the project including dependency locks after `check`. Leave .env, credentials, dependencies, state and generated outputs untracked. Then follow [Release](../release/SKILL.md).
