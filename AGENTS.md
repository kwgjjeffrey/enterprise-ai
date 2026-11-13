# ATS workspace

- `frontend/` is the React application. `server/` is the Rust HTTP API backed by PostgreSQL. The distributed Skill source is `skill/recruitment-superpower/`; its Rust daemon lives under `local-runtime/`.
- Follow each module's `AGENTS.md`. Keep `.trial/` available as a separate prototype; formal code must not import it.
- Talent is the first domain. Do not introduce tenant identifiers. `semantics/` is an independent generic service; recruiting assets live in `semantic-assets/`. Keep new interface copy in English until localization is designed.
- Before handing off a user-facing change, verify the affected workflow in a browser against the real API. For chat changes, verify the Codex App Server connection, live events and history as applicable.
- Delivery includes deployment: after completing and checking an ATS change, publish it directly to the established production environment and verify the affected workflow there before handing off. The user has authorized this as the default; do not wait for a separate publish request. Follow an explicit local-only or do-not-deploy instruction when provided.
