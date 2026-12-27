# Agent Apps

Open **Tools → Agent Apps** at `/agent-apps`. Published pages, installed apps and apps with no Page appear in the same personal directory. Old `/custom-pages` links still work. ATS is a business application. The shared authoring tool is [Agent App Builder](../skill/agent-app-builder/SKILL.md). The legacy `recruitment-builder` entry redirects older requests. Existing connector names and `recruitment/` authorization paths remain valid.

**New app** lets the author select any nonempty combination of Page, Skill and Daemon. Describe the app and choose **Build with agent**. The editable prompt includes only the requested components, Builder command and relevant upstream installer. Review it before sending. Use **Copy prompt** to work in a local agent with access to the author’s development tools. From an existing page, **Build another one** creates a separate project using the authorized source.

- A Page runs in the existing [Page runtime](mf-pages.md). People and agents have the same parameters, state and observed results. The public directory has its own [invocation contract](../semantic-assets/recruitment/agent-apps.yaml).
- A Skill is a separate [awesome-skill-maker](https://github.com/kwgjjeffrey/awesome-skill-maker/releases/latest) project. Resolve the installed maker at run time. Its [installation instructions](https://github.com/kwgjjeffrey/awesome-skill-maker/blob/main/setup/install-skill-prompt.md) cover machines without it.
- A Daemon is a local Rust executable for work that should survive a tab closing. The example has a private Unix socket, a per-start token and a versioned health and stop protocol. It runs until stopped or the user session ends. There is no login service. Launch it only when the user trusts the publisher and wants it running. It runs with the user's OS permissions.

## Create and publish

The [installation prompt](https://recruitment.zhiyuanwangluo.online/api/agent-apps/builder/install.txt) installs the public Builder from a versioned package. It uses the existing authenticated workspace connector for Page builds and access to the API. Use Python 3.9+, Git and the installed maker. Page builds need Node and npm. Daemon builds need Rust and Cargo. Recipients install compiled components.

```sh
builder="$HOME/.agents/skills/agent-app-builder/project/scripts/manage_agent_app.py"
python3 "$builder" new ./word-count --name word-count --title "Word count" --components page,skill,daemon
python3 "$builder" check ./word-count
```

Customize the examples in `page/`, `skill/` and `local-runtime/`. The root `agent-app.json` holds the name, title, version and component list. Review and commit the source and lockfiles in the app's repository. Keep secrets and data out of all distributed files, compiled code and preview text.

```sh
python3 "$builder" build ./word-count
python3 "$builder" publish ./word-count
python3 "$builder" activate ./word-count
python3 "$builder" status word-count
python3 "$builder" start word-count
python3 "$builder" measure word-count "blue sky"
python3 "$builder" stop word-count
```

`publish` creates a private release. `activate` registers the published local components on the author's machine. Combine these with `publish ./word-count --install` when appropriate. Use a trusted local terminal or local agent for activation. A sandboxed web assistant can create the project in its artifacts directory and publish it without permission to change the user's Skill registrations.

## Inspect and share

A page header shows **Skill** and **Daemon** only when present. Apps without a Page have the same controls in their directory detail view. The three views answer different questions.

| View | Data source |
| --- | --- |
| Package | Immutable component version, size, checksum and published Skill entry or Daemon description. Available without the device. |
| On this device | Registered Skill and its current entry, or local worker status and process details. Refresh rechecks the local installation. |
| Source | Local author's project entry, `skill/SKILL.md` or `local-runtime/src/main.rs`. It may differ from the package. |

The latter two views need a compatible connected local workspace daemon. They request only an account-bound release, component and view. No filename or command is accepted from the browser. A recipient does not get the author's source directory. Production distribution of the workspace daemon is separate from publishing an app.

**Share → Create install instruction → Copy instruction** creates a bearer invitation pinned to one version. Send it privately to the recipient. Their local agent uses the indicated workspace account, verifies the manifest and components, then installs the release. The command includes the trusted origin, code and expected digest. Replace `install` with `inspect` to examine metadata first. Anyone with the instruction and a workspace account can redeem it. Only the publisher can issue or revoke instructions. A prior standalone page is bound to a release on its first explicit share.

- The Page copy has a distinct address under the recipient's namespace. Existing authorizations still apply to all runtime queries. Repeating an install returns the same page. The Page compiler's private source snapshot for author forks stays separate.
- Local parts are the allowlisted Skill archive and the selected platform/architecture's executable. Each is limited to 32 MiB. Only one native target is carried per release. The installer checks platform and hashes before activation. The maker verifies and stages the Skill and refuses to replace an unrelated registration. Daemons start stopped.
- **Revoke all instructions** prevents future redemptions of that release. It cannot remove files or pages already installed. The server stores hashes of invitations. Do not log the instruction or include it in app content.

## Versions and recovery

Build outputs live under `.agent-app/releases/<version>` in the project. Component bytes are verified before publication. The server binds the current Page build and checks uploaded component chunks before a release is visible. Incomplete uploads can be repeated. A different manifest requires a new version.

The local installation lives under `~/.local/share/agent-apps/apps/<key>/`. The key includes origin, account, publisher and name. Immutable releases, local worker state, the managed Skill store and the active receipt are separate. A registration in `~/.agents/skills/` points to the selected managed version. Use `AGENT_APPS_HOME` and `AGENT_SKILLS_DIR` consistently for nondefault locations. Exact release IDs disambiguate names.

Stop a running worker before installing an update. Check `status` afterwards. `rollback <app>` restores the previous local components while retaining user state. Published pages have independent histories. No remote deletion or silent downgrade accompanies a rollback.

## Deployment and verification

From clean committed source run `python3 packaging/build_agent_app_builder.py --output "$release/agent-app-builder"`. The external maker validates and builds the Builder. The application serves only the install prompt, versioned archive, manifest and bootstrap from that directory. For a subsequent release that does not change Builder, preserve the verified directory. For changed Builder source bump `skill-project.json` first. The public endpoint has no access to user code or invite material. For local tests set `AGENT_APP_BUILDER_DIR`.

Run `python3 -I skill/agent-app-builder/tests/test_agent_app.py` with Git, Cargo and the external maker installed. The suite uses isolated temporary projects and state. The [directory workflow](../regression_test/cases/pages/custom-pages.mjs) covers browser access, empty search, selection and navigation. For an end-to-end exercise publish each component combination, issue an instruction to an isolated second account, verify repeat install, exercise both views of the Page and the worker, revoke and check that prior installations still work.
