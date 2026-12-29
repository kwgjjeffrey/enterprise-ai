# Enterprise AI workspace

## Repository delivery rules

- Work only in the primary Enterprise AI checkout. Do not create or use additional Git worktrees, including temporary release/build worktrees. Build immutable release archives from committed Git revisions instead.
- Integrate completed work into the primary checkout before publishing. Never publish a stale branch that omits already delivered features. Preserve unrelated completed changes when resolving conflicts.
- Delivery must leave every authored change committed and `git status --short` empty. Check all repository worktrees during cleanup; preserve their commits and unique source before removal. Generated caches and private runtime state are not source changes.
- Product screens contain task-relevant user copy only. Put implementation explanations, design reasoning and developer notes in code comments or developer docs. Do not add them to the UI.

- `frontend/` is the React application. `server/` is the Rust HTTP API backed by PostgreSQL. The distributed Skill source is `skill/recruitment-superpower/`; its Rust daemon lives under `local-runtime/`.
- Follow each module's `AGENTS.md`. Keep `.trial/` available as a separate prototype; formal code must not import it.
- Talent is the first domain. Do not introduce tenant identifiers. `semantics/` owns asset access and runs embedded in production. The paths in `semantic-assets/` are authorization resources shared by Office and recruiting. Preserve them across source moves. Keep new interface copy in English until localization is designed.
- Before handing off a user-facing change, verify the affected workflow in a browser against the real API. For chat changes, verify the Codex App Server connection, live events and history as applicable.
- Delivery includes deployment: after completing and checking an ATS change, publish it directly to the established production environment and verify the affected workflow there before handing off. The user has authorized this as the default; do not wait for a separate publish request. Follow an explicit local-only or do-not-deploy instruction when provided.
- For Semantics permissions, read [the access design](docs/semantics-access.md). Static grants use canonical asset or catalog paths. Preserve `access_grants` as the shared write source and keep business-record access with ATS. Future standalone permission points belong in the Semantics catalog as `access-resource` assets.
- For semantic table registration, first read `semantic-assets/AGENTS.md` and `deploy/AGENTS.md`. Inspect the live schema, query view and reader grant before choosing a release path. Use `deploy/aliyun/semantics.py` for generation, checking and metadata-only publication; a metadata change alone must not trigger Rust, frontend, Runner or Skill builds.

<!-- trace-skill:start -->
## Agent Dev Suite dependency

This project uses the separately installed Agent Dev Suite for instrumentation, trace analysis and regression tests. It is not vendored or Git-tracked here.

If unavailable, install the whole skill:

```sh
curl -fsSL https://raw.githubusercontent.com/kwgjjeffrey/trace/main/setup/install.sh | sh
```

The installer verifies the release and prepares private runtime dependencies. Default installation: ~/.codex/skills/trace; set TRACE_INSTALL_DIR for another agent host. Read the installed SKILL.md, then load only instrumentation/, analysis/ or regression_test/ instructions needed for the task. Use setup/run.sh when Node is not on PATH.

Project registries, adapters and cases stay in this repository; tokens and personal destinations stay in ignored or external private configuration. No configured destination means tracing stays disabled. Before regression work, read the project regression instructions at regression_test/AGENTS.md and README.md if present. Start with filtered cases and plan for the changed capability; do not dump the full catalog or run every case for a small change. Discover the project's actual registry paths; do not assume the skill installation owns project data.
<!-- trace-skill:end -->

## UI component contract — mandatory

- Before implementing a business control, first inspect **omni-builder semantic components** for a suitable existing component. Prefer it when suitable. If it lacks the needed capability, use an established component library (including installed shadcn components) and document the selection reason. Do not hand-build generic controls already provided by these libraries, or label an unrelated implementation as an Omni component. Read the installed `omni-builder/SKILL.md` and its page/common-components instructions when evaluating its components.
- Keep a verifiable source manifest for copy-in mother components. Preserve schema, value protocols, and the single accept/provide state used by people and Agents. Host adapters may connect the existing API/theme; they must not create a second field implementation or Agent-only state.
- No native browser date, time, datetime-local, or month pickers for business fields. No hand-written calendar grids, time wheels, month grids, select popups, or dialogs. Use a suitable existing Omni component first, otherwise a mature calendar/select/overlay library. Integrate it through a shared adapter when needed and document the choice; do not patch only one screen or silently fall back to a text/native input.
- Before delivery, audit every affected component and every shared consumer: open the dropdown/calendar/time control, select values, exercise keyboard and Escape/focus return, test empty/disabled/error states and narrow width, save through the real API, reload, and confirm persisted values and Agent-visible state. A closed-control screenshot, compilation, or a passing unit test alone is not acceptance.
- Component-source and forbidden-control checks are required build gates. Keep the repository component inventory/audit up to date. Never claim a component or workflow passed unless that exact interaction was exercised. Deployment and production verification remain required above.
