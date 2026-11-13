# ATS workspace

- `frontend/` is the React application. `server/` is the Rust HTTP API backed by PostgreSQL. The distributed Skill source is `skill/recruitment-superpower/`; its Rust daemon lives under `local-runtime/`.
- Follow each module's `AGENTS.md`. Keep `.trial/` available as a separate prototype; formal code must not import it.
- Talent is the first domain. Do not introduce tenant identifiers. `semantics/` is an independent generic service; recruiting assets live in `semantic-assets/`. Keep new interface copy in English until localization is designed.
- Before handing off a user-facing change, verify the affected workflow in a browser against the real API. For chat changes, verify the Codex App Server connection, live events and history as applicable.
- Delivery includes deployment: after completing and checking an ATS change, publish it directly to the established production environment and verify the affected workflow there before handing off. The user has authorized this as the default; do not wait for a separate publish request. Follow an explicit local-only or do-not-deploy instruction when provided.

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
