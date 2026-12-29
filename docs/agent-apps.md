# Agent Apps

An app can contain any nonempty subset of Page, Skill and local extension. The user's existing Superpower daemon hosts all installed extensions. A Skill that only needs workspace data or an open Page uses the host directly without a local extension.

| Need | Path |
|---|---|
| Show a report | The Page uses the viewer's authenticated semantic functions or SQL, with existing grants and row policies. |
| Read records in a conversation | User → agent → Skill → shared daemon → semantic function or SQL. No tab opens. |
| Operate the visible Page | Skill → daemon → selected Page instance → shared accept/provide contract. The human and agent see the same values. |
| Keep device data | Page or Skill → declared local operation → app-specific SQLite database. A committed change refreshes subscribed Pages. |
| Perform background work | The daemon runs a named SQL write in the same transaction as a triggering edit or on an explicitly enabled interval. |

## Use the installed Builder

The [installer](https://recruitment.zhiyuanwangluo.online/api/agent-apps/builder/install.txt) pins a published version. The [Builder project guide](../skill/agent-app-builder/project/SKILL.md) has concrete commands for forks, reports and apps with multiple components. Use the installed [awesome-skill-maker](https://github.com/kwgjjeffrey/awesome-skill-maker/releases/latest) for Skill authoring and managed installation. The registered connector is `recruitment-superpower`. Its package name and the `recruitment/` asset namespace remain stable across applications.

```sh
builder="$HOME/.agents/skills/agent-app-builder/project/scripts/manage_agent_app.py"
python3 "$builder" doctor
python3 "$builder" assets docs --type function
python3 "$builder" view recruitment/api/docs/list
python3 "$builder" new ./doc-finder --name doc-finder --components page,skill --asset docs=recruitment/api/docs/list
python3 "$builder" check ./doc-finder
```

Keep a separate app source repository. Customize and commit the reviewed app and its generated locks. Then run `build ./doc-finder` and `publish ./doc-finder --install` on a trusted local device. A sandboxed assistant can publish from its artifact workspace. Use `activate ./doc-finder` on the author's device to register a published version. Verify the installed paths and read back the rendered data.

### Workspace contracts

`agent-app.json` names components and maps aliases to stable semantic paths. Table and view aliases also select explicit columns. After changing bindings run `sync PROJECT`. It reads the authenticated contracts and generates `page/src/app.assets.ts` and `skill/app/assets.json`. Check and build reject stale mappings. Generated table queries use quoted validated identifiers, the first selected column for ordering and a bounded 50-row window. Select a stable unique key first. Page and Skill queries use the caller's permissions at execution. Bindings carry neither rows nor credentials.

### Shared local host

Use [the local schema and job guide](../skill/agent-app-builder/project/local.md) for a complete stock ledger. Protocol 1 requires shared runtime 0.2.29 or later. `doctor` reports the installed engine and running host separately. A missing or older host blocks activation of a local extension. Page and Skill releases with no local extension have no such requirement.

- The app ships `local.json` containing versioned additive migrations, typed parameterized operations and optional jobs. No separate process, package executable, database contents, run history, enablement flag or login item is distributed by the extension. The daemon cannot accept arbitrary SQL through these named operations. Third-party Page and Skill code still requires trust in the publisher.
- A Skill addresses `local/PUBLISHER/APP/OP` with the same function call protocol as a workspace function. Search and view expose only active Skill-callable operations for this account. `page`, `skill` and `job` callers are checked separately.
- The Page uses `context.api('local/OP', params)` over a loopback channel. The workspace issues a one-use ticket for the signed-in user and active Page build. A matching native grant redeems it. The daemon rechecks the active receipt, digest and allowed caller. The binding expires after ten minutes. Reconnect reloads observed state and never replays an interrupted write. Operation parameters and results bypass hosted APIs. Keep private data out of URL fields, hosted calls and logs.
- Each database lives under `~/.local/share/agent-apps/apps/<key>/data/`. The key includes workspace origin, user, publisher and app name. One scheduler services all enabled apps. Invalid packages, missing credentials and disabled schedules do not run. Interval jobs are opt-in per active release. A device that was asleep processes one due run on resume. The daemon does not execute arbitrary background scripts or start model turns.
- An exclusive installation lock separates upgrades from live calls. An upgrade tests migrations against the recipient's existing database before installing a hosted Page. A database backup precedes new migrations. The transaction validates current and previous queries. `rollback APP` reactivates the previous local release without replacing user data with an older snapshot. A version change disables interval jobs. The hosted Page has its own history. Check its build separately. Same-version reinstall preserves enabled schedules. Legacy workers can be stopped and inspected. New builds and invitations reject per-app services.

## Sharing and previews

The author's source stays in the project. The package preview describes the exact immutable release. The device preview inspects active state and version. Source previews resolve the registered local project. These views also work from the directory for apps without Pages.

[Build and publish](../skill/agent-app-builder/release/SKILL.md) writes `.agent-app/releases/<version>` and publishes selected parts under the authenticated account. The Page compiler stores a separate private source snapshot for authorized forks. The workspace verifies the Page build, uploaded sizes and digests. An interrupted upload can resume. Different content requires a new version.

Share gives the recipient an immutable public installer URL and one local command. Download `/downloads/agent-apps/<sha256>/install.py` into an empty directory with Python 3.11+ and verify its bytes against the SHA-256 in the original URL before running anything. Use the supplied `uv run` command in that directory. Without uv, use `python3 -I install.py "$reference"` on the same verified file. The private argument is `publisher/app@version#ticket`. The ticket encodes the invitation and the SHA-256 of the application manifest. Only authenticated request bodies carry the ticket to the service. Keep the complete command private.

Ship [the staging helper](../deploy/aliyun/stage-agent-app-installer.sh) with the Aliyun activation scripts. It publishes the exact installer under its digest, retains previous versions and rejects conflicting bytes before switching traffic. The original `/api/agent-apps/install.py` endpoint remains available to older invitations.

The [recipient installer](../packaging/agent_app_install.py) runs with Python 3.9+ and the recipient's own Superpower account. On a fresh Mac it uses the shared connector's existing signed release channel. First use requires the recipient's interactive authorization. It leaves existing installations and accounts in place. Legacy code and digest commands keep working.

Recipients need neither Builder nor a developer Skill. Before redeeming an invitation, the [installation library](../skill/agent-app-builder/setup/install_agent_app.py) checks the destination, confirms that a Skill link can be written when needed, and validates the downloaded parts and published preview. The [installer resolver](../skill/agent-app-builder/setup/resolve_skill_installer.py) only runs for Skill components. It uses an installed maker when available. Otherwise it verifies the upstream archive size and SHA-256 before running the official installer from a temporary directory. The archive stays in memory for this invocation. No maker entry is registered. Invitations carry no workspace grants. A revoke prevents new redemptions for that release and leaves installed copies intact. Do not log invitations or package credentials.

To update the installer dependency, verify the upstream [public release](https://github.com/kwgjjeffrey/awesome-skill-maker/releases/tag/v0.1.2), tag commit and manifest. Mirror the unchanged archive under `/opt/recruitment/downloads/awesome-skill-maker/<tag>/<asset>` and compare the HTTPS response with the release bytes. Keep the resolver's version, size and digest in sync. A transport failure can use the same immutable release from GitHub. A checksum mismatch stops installation.

## Deployment and verification

From clean committed source run `python3 packaging/build_agent_app_builder.py --output "$release/agent-app-builder"`. The maker validates and builds the Builder. This also packages the recipient installer. To update only the installer, preserve the Builder directory in the new release and run `python3 packaging/build_agent_app_installer.py --origin "$origin" --output "$release/agent-app-builder"` from a committed archive. Keep the previous Builder artifacts for older commands. Use `AGENT_APP_BUILDER_DIR` for isolated tests. Ship the shared connector and host through their separate signed release channel.

Run `cargo build --locked -p ats-daemon`, `cargo test --locked -p ats-daemon extensions`, `cargo test --locked -p ats-server agent_apps` and `python3 -I skill/agent-app-builder/tests/test_agent_app.py` with Git and the external maker. The [directory case](../regression_test/cases/pages/custom-pages.mjs) exercises browser controls. For end-to-end acceptance use the installed artifact outside the checkout, publish all seven subsets, install from a second account, verify row isolation, test both Page and Skill reads, verify local change events and schedule isolation, then revoke and repeat access checks.
