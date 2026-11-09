# ATS server

- Group code by domain under `src/`. In each domain separate Axum routes (`api`), application rules (`service`), data types (`model`) and SQL (`dao`).
- Use PostgreSQL and SQLx bound parameters. Schema changes go in `migrations/`; keep development fixtures explicitly opt-in.
- The HTTP server does not launch agents or store agent conversation history. Keep application configuration in environment variables.
- Run `cargo fmt --all --check` and `cargo clippy --workspace --all-targets -- -D warnings` from the workspace root.
