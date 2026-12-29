# Enterprise AI workspace

The [workspace guide](docs/enterprise-workspace.md) covers the application switcher, Directory, Messages, [Docs](docs/office-docs.md), [Sheets](docs/office-sheets.md) and [Calendar](docs/office-calendar.md). ATS continues to manage Talent, Jobs, Applications and Leads. The assistant sidebar connects the current record to a local Agent session.

## Source map

Open the `enterprise-ai` checkout as one workspace. [The app registry](server/config/applications.json) maps the user-facing apps to routes and assets. The [React frontend](frontend/) and [Rust API](server/) share those contracts.

| Application | React | Rust | Page assets |
| --- | --- | --- | --- |
| Messages | [messages](frontend/src/features/messages/) | [messages](server/src/messages/) | [messages](semantic-assets/recruitment/messages/) |
| Docs | [docs](frontend/src/features/docs/) | [documents](server/src/documents/) | [docs](semantic-assets/recruitment/docs/) |
| Sheets | [sheets](frontend/src/features/sheets/) | [sheets](server/src/sheets/) | [sheets](semantic-assets/recruitment/sheets/) |
| Calendar | [calendar](frontend/src/features/calendar/) | [calendar](server/src/calendar/) | [calendar](semantic-assets/recruitment/calendar/) |
| Directory | [people](frontend/src/features/people/) | [people](server/src/people/) | [people](semantic-assets/recruitment/people/) |
| ATS | [talent](frontend/src/features/talent/), [job](frontend/src/features/job/), [application](frontend/src/features/application/) | [talent](server/src/talent/), [job](server/src/job/), [application](server/src/application/) | [catalog](semantic-assets/recruitment/) |

[Office locations](server/src/office/) belong to recruiting. The collaboration apps each own their domain code.

- **Semantics** owns [metadata](semantics/src/metadata/), [indexing](semantics/src/index/), [access](semantics/src/access/) and [invocation](semantics/src/invocation/). Each asset path is an [access resource](docs/semantics-access.md). Preserve `recruitment/...` and its inherited grants when moving source files. [Query Core](query-core/src/) validates SQL for the shared query path.
- **References** connect the [assistant](frontend/src/features/chat/) to the [object API](server/src/objects/). The API checks the source asset and dispatches to domain readers, which enforce record access. A `sem://` reference addresses an object independently of the current route. The object API and local `view` tool share the [text renderer](reference-text/src/lib.rs).
- **Execution** uses the [page runtime](page-runtime/) and the [installed Skill](skill/recruitment-superpower/) with its [local daemon](skill/recruitment-superpower/local-runtime/). The deployed service and binary names remain stable.
- **Delivery** uses [regression cases](regression_test/), [packaging](packaging/) and [deployment scripts](deploy/aliyun/).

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

Install Python 3.9+, curl, OpenSSL and the Codex CLI, then sign in with `codex login`. Copy the command from **Assistant**, or run the published installer from any terminal directory:

```sh
curl -fsS https://recruitment.zhiyuanwangluo.online/downloads/recruitment-superpower/install.sh | sh
```

The installer verifies and downloads two components, the Skill and the matching platform's compiled Rust runtime. It registers the installed Skill at `~/.agents/skills/recruitment-superpower`. Component versions, data and configuration live under `~/.local/share/recruitment-superpower/`.

Use the installed Skill's `setup.sh check`, `upgrade`, `rollback`, `status`, `stop` and `restart` commands to manage it. Starting again reuses a matching live runtime and reports port conflicts. The frontend defaults to loopback port `4184`; the copied installer command carries the page's configured port and origin.

Codex App Server owns the conversations. The runtime loads the installed Skill's root SKILL.md into `developerInstructions` on ATS thread creation and resume. The browser keeps messages in memory and only the selected thread ID in its URL. Runtime artifacts remain in the external data directory across component updates.

## Talent API

- `GET /api/talent`: `q`, `location`, `availability`, `minExperience`, `page`.
- `GET /api/talent/facets`: available locations and directory-wide counts.
- `GET /api/talent/:id`: contact information and resume details.

A Talent record has a unique normalized phone number, list fields and a JSONB resume for work experience, education and skills. Search covers selected profile and resume fields in PostgreSQL. Search projections and additional indexes can be designed when real data volumes and queries are known. The bundled Skill can discover the Talent page, apply its filters and read the actual result.

Work history is the editable source for career information. Role and company come from the same most recent experience: current roles first, then end month and start month descending, with array position breaking ties. Future starts are excluded. Completed experience years use the union of dated work periods, excluding overlaps, gaps and future months; year-only legacy dates use January. Undated legacy role/company facts are preserved as work-history entries. PostgreSQL projects the summary columns for every writer, including Lead conversion; Talent reads and minimum-experience filters calculate years as of the current month. Create/edit page and API contracts do not accept a separate role, company or year counter. Run `psql -v ON_ERROR_STOP=1 -d ats -f server/tests/talent_career.sql` against a migrated development database to check these rules; the test rolls its fixtures back.

## Recruiting workflows

- Jobs have editable requirements and an internal draft, open or closed status. Open jobs accept new applications.
- Jobs have an owner, collaborators and a hiring manager. Any of these roles can see the job and its Applications; API lists, direct links, nested activities and controlled SQL enforce the same account boundary. New Jobs default their owner to the signed-in account. Migration 17 assigns legacy records automatically only in a single-account installation.
- Resume evaluators and interviewers are Job defaults. They do not grant access. Sending for evaluation prefills all default evaluators and creates their tasks atomically. Scheduling an interview puts the Job's interviewer accounts first and preselects the first account. **Save to job** starts unchecked and appends selected accounts without replacing existing defaults. Actual task assignments retain the access needed to process that Application.
- An Application connects one Talent to one Job. Select a job from the Talent profile to see that application's stage history and activities. Interview feedback completes a scheduled arrangement or creates a completed arrangement in the same transaction.
- A Lead can be created without a phone. At conversion the normalized phone resolves the Talent, and the lead's notes are copied with provenance. Lead notes become read only, and new notes go on the Talent profile.
- Leads have an owner, defaulting to the signed-in account. Edit it in the Lead form or directly in the Lead grid; selecting an owner in the grid saves that cell immediately.

SQLx records applied migrations in the database. To run an earlier Git checkpoint, use a database snapshot from that checkpoint or run it against a fresh development database.

See [Aliyun deployment](deploy/aliyun/README.md) for the hosted preview and Google login configuration. The [Agent semantics design](docs/agent-semantics.md) describes the planned discovery and action interfaces.

## Resume evaluation tasks

**Send for evaluation** assigns an application to a registered user. **My Tasks** shows that user's pending and completed resume evaluations. The task workspace displays the resume alongside the same Decision / Reasons / Notes form used by **Add evaluation**. Decisions are Yes or No; custom reasons can be added with Enter. Saving a task records its evaluation and completion atomically, and concurrent submissions cannot create duplicate evaluations.

Evaluation authors come from the authenticated session, never from client-provided names. Only the author can edit their evaluation. Older records without a verified author are displayed as **Unknown evaluator (legacy record)**. Evaluation writes require sign-in even when anonymous local browsing is enabled.

The default reason labels are in `server/config/evaluation-reasons.json`. Set `ATS_EVALUATION_REASONS_FILE` to an absolute path to a deployment-specific JSON array of strings. The server validates and loads this configuration at startup; restart it after editing. No tenant identifiers or configuration UI are introduced.
