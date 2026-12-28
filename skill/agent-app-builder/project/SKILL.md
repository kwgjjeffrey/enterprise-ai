# Build an Agent App project

Use Python 3.9+ and Git. For a Page use Node/npm and the registered workspace connector. For Skill work use the installed [awesome-skill-maker](https://github.com/kwgjjeffrey/awesome-skill-maker/releases/latest). If outside the standard Codex or Agents skills directories set `AWESOME_SKILL_MAKER_DIR`. Run commands from the parent of a new project directory. Inside chat use the current artifacts directory.

## Select the required pieces

Choose any nonempty subset of `page,skill,local`. Omit `local` if the app only calls hosted APIs or operates a Page. All connections and interval jobs use the existing Superpower daemon. Do not create a process, login item, port or credential store for an app.

```sh
builder="$HOME/.agents/skills/agent-app-builder/project/scripts/manage_agent_app.py"
python3 "$builder" doctor
python3 "$builder" new ./field-notes --name field-notes --title "Field notes" --components page,skill,local
python3 "$builder" check ./field-notes
```

- `agent-app.json` owns identity, version, components, asset aliases and table projections. Keep all selected component sources in this directory. Use a new Git repository for this app.
- `page/` holds the portable Page. Read the connector's `builder/page/SKILL.md` and `builder/page/semantics.md`. Keep one schema, use `context.accept` for input and `usePageQuery` or `context.provide` for visible results. Use `--fork users/you/pages/original` on `new` for an authorized source. A recipient's compiled copy does not confer source access.
- `skill/` is a maker project. Replace the example and its descriptions with the requested behavior. Use `--repository owner/repository` for a hosted source. Reuse `app/scripts/invoke_app_operation.py` for the registered connector. No connector or maker copy goes into the package.
- `local/` defines a private on-device database and named operations. See [local extensions](local.md). Check `doctor.localBuild` before testing or packaging and `localReady` before live use. Requires runtime 0.2.29+ with local extension protocol 1.

## Connect workspace data

Discover assets with the user's account. Check the exact paths, input, effect, result fields and permissions. Use a direct API for data even when another Page is open. Send a Page action only for visible state or a requested UI change.

```sh
python3 "$builder" assets docs --type function
python3 "$builder" view recruitment/api/docs/list
python3 "$builder" new ./doc-finder --name doc-finder --components page,skill --asset docs=recruitment/api/docs/list
python3 "$builder" view recruitment/tables/jobs
python3 "$builder" new ./open-roles --name open-roles --components page,skill --asset jobs=recruitment/tables/jobs --columns jobs=id,title,department
```

Repeat `--asset` for multiple bindings. A table or view requires `--columns` with a stable unique sort key first. Both clients read the same authorized 50-row page. Search filters that page. For other analytics use the Page SDK's SQL components with server-side filtering and bounded projections.

On a new Page with hosted bindings the first supported read function or table supplies the example view. For a custom layout or a write-only API create a project first, add `assets` in the manifest and run `python3 "$builder" sync ./doc-finder`. With `local` the default view is local. All aliases remain available. After binding changes run `sync`, then adapt the controls and module instructions. Sync refreshes `page/src/app.assets.ts` and `skill/app/assets.json`, preserving the authored Page and Skill code.

Use `context.api(assets.docs, {q})` on the Page. In the installed Skill's `app/` directory run `python3 scripts/invoke_app_operation.py api docs --params '{"q":"Plan"}'`. For a table use `api jobs --params '{"page":2}'`. Verify a live Page with `python3 scripts/invoke_app_operation.py page` and a field patch with `page --params '{"q":"Plan"}'`. If multiple standalone Pages are connected, select the intended `--instance` explicitly. Never replay an ambiguous write.

Review and commit the project including dependency locks. Exclude credentials, live records, dependencies and build outputs. Follow [Release](../release/SKILL.md).
