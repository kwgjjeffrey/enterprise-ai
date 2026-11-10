# ATS Workspace

An applicant tracking workspace for Talent, Jobs, Applications and Leads. Applications share the Talent profile and add stage history and recruiting activities. The optional assistant sidebar connects to the user's local Codex App Server.

| Directory | Responsibility |
| --- | --- |
| `frontend/` | React, React Router, shadcn and assistant-ui |
| `server/` | Axum HTTP API and PostgreSQL |
| `daemon/` | Rust bridge to the local Codex runtime |

## Run locally

Use a running PostgreSQL instance with an empty database named `ats`, Rust and a Node version supported by Vite. Run these commands from the project root:

```sh
npm ci --prefix frontend
export DATABASE_URL=postgresql://127.0.0.1:5432/ats
cargo run -p ats-server -- --seed  # Optional: fictional recruiting records
cargo run -p ats-server
```

In another terminal:

```sh
npm --prefix frontend run dev
```

Open [Talent Pool](http://127.0.0.1:4183/talent). Vite proxies `/api` to `127.0.0.1:4182`; the server applies migrations at startup. To serve the built frontend from Axum, run `npm --prefix frontend run build`, then start the server with `ATS_FRONTEND_DIR=frontend/dist`. Local loopback development can run without sign-in. Deployments set `ATS_REQUIRE_AUTH=1` and supply an OIDC configuration.

## Local assistant

Install Rust, curl and the Codex CLI on the same machine as the browser, and sign in with `codex login`. Copy the startup command from **Assistant**, or run the launcher from the project root.

```sh
sh daemon/start.sh
sh daemon/start.sh https://recruitment.zhiyuanwangluo.online
```

The first command uses the local preview origin. The second uses the hosted origin. Use one at a time. The launcher checks that the daemon serves the selected origin and reuses a matching instance. It runs a new daemon in the foreground and reports conflicts on the configured loopback port. To switch origins, stop the running daemon with Ctrl+C and run the command for the other origin. Add `--status` before the optional origin to check without starting.

The browser defaults to `127.0.0.1:4184`. Custom frontend builds can set `VITE_ATS_DAEMON_URL`; the copied command uses that URL's port. When starting manually for a custom build, set the matching `ATS_DAEMON_PORT`.

The daemon uses the Codex CLI's existing login and `gpt-6-sol`. Codex App Server stores and restores the conversations. The browser keeps messages in memory and puts only the selected thread ID in the URL fragment. The daemon renders generated image payloads and project-local files in `daemon/artifacts/`.

## Talent API

- `GET /api/talent`: `q`, `location`, `availability`, `minExperience`, `page`.
- `GET /api/talent/facets`: available locations and directory-wide counts.
- `GET /api/talent/:id`: contact information and resume details.

A Talent record has a unique normalized phone number, list fields and a JSONB resume for work experience, education and skills. Search covers selected profile and resume fields in PostgreSQL. Search projections and additional indexes can be designed when real data volumes and queries are known. Semantics and page operations are outside the current scope.

## Recruiting workflows

- Jobs have editable requirements and an internal draft, open or closed status. Open jobs accept new applications.
- An Application connects one Talent to one Job. Select a job from the Talent profile to see that application's stage history and activities. Interview feedback completes a scheduled arrangement or creates a completed arrangement in the same transaction.
- A Lead can be created without a phone. At conversion the normalized phone resolves the Talent, and the lead's notes are copied with provenance. Lead notes become read only, and new notes go on the Talent profile.

SQLx records applied migrations in the database. To run an earlier Git checkpoint, use a database snapshot from that checkpoint or run it against a fresh development database.

See [Aliyun deployment](deploy/aliyun/README.md) for the hosted preview and Google login configuration. The [Agent semantics design](docs/agent-semantics.md) describes the planned discovery and action interfaces.
