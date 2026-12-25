# Recruiting domain regression

The installed Agent Dev Suite owns execution, browser lifecycle, assertions, screenshots and run history. This repository owns cases, fixtures and environment bindings. No Dev Suite runtime is copied into the repository.

The five domains are resume evaluations, assessments, interview arrangements, interview feedback and offers. `activity` is only the unchanged frontend's transport adapter. Each domain has an API integration case and a real browser case. Additional cases verify the physical schema and cross-account access/revocation.

## Prepare the isolated environment

Requirements: PostgreSQL with local `createdb` access, Rust, Python 3, Google Chrome and the installed Agent Dev Suite. Build the server and use an existing frontend build. The preparation command never edits or rebuilds frontend source.

```sh
cargo build --locked -p ats-server
python3 regression_test/support/prepare.py start --web-dir /absolute/path/to/existing/web
```

The default database is `ats_domain_migration_check`; API port is 4620 and the fixture login helper is 4621. The helper signs the browser into a disposable fixture account only. Its five synthetic accounts and sessions belong to the isolated database. Credentials, logs and process receipts stay in `/tmp/ats-domain-regression`, outside Git. A test case creates its own Job, Talent and Application and removes those records in `finally`, including on failure. Preparation never truncates a shared database. Stop owned processes with `python3 regression_test/support/prepare.py stop`.

The environment adapter performs read-only prerequisite checks. An unavailable prerequisite blocks execution; it does not turn an API failure into a pass. The selected `headless` browser is explicitly for this isolated fixture environment and never borrows a personal profile.

## Select, plan and execute

```sh
TRACE_SKILL="$HOME/.codex/skills/trace"
sh "$TRACE_SKILL/setup/run.sh" regression_test/cli.mjs cases --repo "$PWD" --modules recruiting/offer
sh "$TRACE_SKILL/setup/run.sh" regression_test/cli.mjs plan --repo "$PWD" --modules recruiting/offer --selectedOnly true
sh "$TRACE_SKILL/setup/run.sh" regression_test/cli.mjs run --repo "$PWD" --modules recruiting/offer --selectedOnly true
```

Use `--modules recruiting` for final acceptance of the whole split. Inspect `record --id RUN_ID --problems`. Preserve failed records and append scoped repair rounds with `--runId RUN_ID`. Review actions, actual API responses, persisted IDs, assertion boundaries, screenshots and cleanup before promoting trial cases to active. A metadata-only maturity promotion does not require another execution.

Cases assert functional behavior; they declare no unmeasured performance budget. Dev Suite stores timing diagnostics and screenshots under the ignored `.runs/` directory. Checked-in acceptance evidence contains the run ID and redacted assertion counts, never sessions or private tokens.

## Database reset policy

The pre-launch structural change deliberately deletes old activity, evaluation-assignment and video-room data. It does not transform or preserve historical activity contents. Accounts, Talent, Jobs, Applications and Leads remain. Fresh database startup and the new domain workflows are the acceptance target. Historical schema files remain immutable for SQLx's migration ledger.

## Production delivery

Deploy only the committed server and the five table asset definitions. Copy the currently deployed frontend and Semantics browser byte-for-byte. Recruitment preflight runs the candidate against a fresh temporary database before activation; it cannot apply the reset to the live database during preflight. The normal release script owns the database backup and activation lock. Verify the production schema, affected signed-in workflows and semantic SQL, then remove production test fixtures.

## Application funnel

Use `--index regression_test/funnel.config.yaml --environment funnel-isolated-local` and select `ats.query.application-funnel,ats.pages.application-funnel,ats.recruiting.assessment.gui`. This profile uses API/fixture/Semantics ports 4660/4661/4662 and the dedicated `ats_domain_application_funnel` database. Prepare the existing API helper with the corresponding `ATS_TEST_*` and `ATS_REGRESSION_HOME` settings; point `ATS_PAGE_RUNNER_DIR` at the existing compiled Runner, and use a case-owned installed daemon on 4664. Set its **ATS_SEMANTICS_ORIGIN** explicitly as well as the API origin so synthetic fixture authentication never reaches production Semantics. Authorize only through the loopback fixture opener. Build/publish the funnel with that daemon's `RECRUITMENT_HOME`, then copy its publication receipt to the profile's `funnelPublicationFile`. Do not switch the normal user's daemon to a fixture identity.

The dedicated index starts the browser at this profile's fixture login URL; changing environment parameters alone does not replace the default index's browser entry URL. Fixture creation and cleanup take explicit database/API/directory arguments and refuse to overwrite an existing receipt. Cases own 32 Applications and all associated recruiting records. They test 15 distinct-Application metrics, repeated activities, two levels of pagination, unknown completion clocks, cross-month interview numbering, current-owner attribution, read access/revocation, every clickable total and grouped drilldown. Preserve setup failures and repair rounds. Check the signed-in production Page separately before handoff.

For HTTPS production acceptance, the browser must allow this site's connection to the installed local Agent daemon. Chrome's origin-scoped `local-network-access` permission was required in the dedicated acceptance profile; a loaded report with `Opening page…` and no WebSocket event does not prove the Agent bridge is ready. Check actual native invocation, rather than weakening browser enforcement or replacing observed state.

## Chat interactions

`chat.config.yaml` selects the isolated 4650 API / 4651 login helper / 4652 Semantics fixture and a source daemon on 4654. Build the frontend with `VITE_ATS_DAEMON_URL=ws://127.0.0.1:4654/api/chat` into the fixture web directory, and start it with the existing `support/prepare.py` environment overrides. Start the daemon with a separate `RECRUITMENT_HOME`, the same loopback origins and the fixture PKCE browser command; never point this case at production. Create its harmless image with `python3 regression_test/support/create_chat_image.py /tmp/ats-chat-image-fixture.png`. Use `plan` then `run` with `--index regression_test/chat.config.yaml --modules chat/interactions --selectedOnly true --timeoutMs 360000`. The case uses real Codex turns to verify vision and semantic metadata reads. It does not mutate recruiting data. The image padding intentionally exceeds the former 64 KiB chat message limit; history and tool assertions use actual native responses, not fabricated events.


### Chat display records

The display-to-user cases use the same chat-local API/fixture/Semantics profile and an isolated runtime on 4654. Install the signed candidate into an external immutable version store with its own registered entry; bind that store as displayRuntimeHome (default /tmp/display-to-user-local-runtime). Keep the normal production runtime on 4184. Set ATS_SEMANTICS_ORIGIN to the fixture service and RECRUITMENT_BROWSER_COMMAND to support/authorize_mf_fixture.py. Never register the source checkout as an installed Skill.

Plan/run ats.chat.display-to-user first, then ats.chat.display-compatibility. The second case reads only the owned runtime's operation metadata to identify the first case's session. It verifies the recorded long output and the shared catalog grid. Both use actual Codex App Server and authenticated read-only SQL; malformed XML is an explicitly printed protocol error fixture. No business fixture records are created. Stop only the owned runtime and prepare.py helpers afterwards.

## Enterprise workspace

The `enterprise-local` profile uses an isolated PostgreSQL instance with pgvector on loopback port 54468. Start that instance first, with an account allowed to create the disposable databases. The embedded Semantics profile is required for the directory administrator and grant checks. Both ordinary and enterprise profiles use API port 4620 and login port 4621. Stop the other local profile first.

```sh
export TRACE_SKILL="$HOME/.codex/skills/trace"
export ATS_REGRESSION_HOME=/tmp/ats-enterprise/local
export PGHOST=127.0.0.1 PGPORT=54468
export ATS_TEST_DATABASE_URL=postgresql://127.0.0.1:54468/ats_domain_enterprise
export ATS_TEST_ORIGIN=http://127.0.0.1:4620
export ATS_TEST_SEMANTICS_ORIGIN=http://127.0.0.1:4622
export VITE_ATS_DAEMON_URL=ws://127.0.0.1:4654/api/chat
cargo build --locked -p ats-server
npm --prefix page-runtime ci
npm --prefix frontend ci
npm --prefix frontend run typecheck
npm --prefix frontend run test:pages
npm --prefix frontend run test:office
npm --prefix frontend run build
python3 regression_test/support/prepare.py start --embedded
sh "$TRACE_SKILL/setup/run.sh" regression_test/cli.mjs cases --repo "$PWD" --environment enterprise-local --modules office
sh "$TRACE_SKILL/setup/run.sh" regression_test/cli.mjs plan --repo "$PWD" --environment enterprise-local --modules office --selectedOnly true
sh "$TRACE_SKILL/setup/run.sh" regression_test/cli.mjs run --repo "$PWD" --environment enterprise-local --modules office --selectedOnly true
python3 regression_test/support/prepare.py stop
```

The GUI tests use the installed Chrome and disposable login helper. Office tests create their own conversations, documents, workbooks, events, profiles and temporary departments. Their assistant transport is controlled for deterministic browser requests. Validate native authentication, live Agent turns and resuming history separately with the signed local installation, an isolated home and the loopback fixture opener. Never point a fixture at production.

The enterprise profile seeds three non-login comparison contacts from `server/fixtures/message-mocks.sql` in the disposable `ats_domain_enterprise` database. The comparison case creates its own private rooms, checks each viewpoint and removes those rooms. The contacts stay outside the organization and sharing pickers. For an interactive signed-daemon run launched from Codex Desktop, unset `CODEX_INTERNAL_ORIGINATOR_OVERRIDE` in that isolated test process before starting the daemon. Confirm the session is filed under `ats_workspace` before checking the link back from a reply. Use a fresh home for the run so a session from another client cannot satisfy the check.

For performance measurements, build with `cargo build --release --locked -p ats-server` and set `ATS_TEST_SERVER_BINARY="$PWD/target/release/ats-server"` before starting the isolated profile. Stop any previous fixture server before switching binaries. Select `--ids ats.office.workspace.concurrency` in both the plan and run commands to exercise the four products together. Each run uses 16 independent sessions, 12 rounds of 64 HTTP writes and a browser observing the shared group. Replays and a same-cell collision run after the timed rounds. Each per-product measurement covers the HTTP call through decoding the response body. Inspect the separate browser and large workbook cases for rendering costs.

For the optional recruiting channel-source GUI case, compile the independent Runner, set `ATS_PAGE_RUNNER_DIR`, `ATS_PAGE_FILES`, `ATS_INTERNAL_API_ORIGIN` and the isolated `ATS_PAGE_DAEMON_URL` before server startup. Use the installed Builder's funnel template and the case-owned daemon to publish into the isolated environment. Save the local response at the profile's `funnelPublicationFile`. This extra report is not required by the office cases. Restore production build settings before packaging a real release.
