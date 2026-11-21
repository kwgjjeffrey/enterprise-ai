# Local Agent providers

The assistant selects Codex, MyFlicker or WorkBuddy. The URL contains only the
provider ID and its native conversation ID. Switching clears the in-memory draft,
messages and history before opening a new connection. A running response prevents
switching. An older daemon exposes Codex only until it is upgraded.

`chat.rs` owns the browser socket, tab lease, private Skill channel, typed path
selection and operation lifecycle. `codex.rs` retains Codex's App Server adapter,
model selection, originator filter, sandbox and image/file handling. The installed
Skill's `utils/agent_harness.py` adapts the other two providers through private
JSONL. No chat history is added to SQLite or browser storage.

## MyFlicker

Discovery prefers the installed desktop `flick` CLI; `ATS_MYFLICKER_CLI` may select
another compatible executable. Legacy `myflicker` 0.3 is a different protocol and
is deliberately not selected. The adapter registers the dedicated
`data/artifacts/myflicker` directory as an ATS project on the local execution node,
then uses native session listing, oldest-first cursor-paginated history, send,
metadata and stop commands. It never reads the user's Workshop or other projects.
Provider materialized messages are polled while a run is active, preserving native
message IDs, tool results and final state; this is not token-level ACP streaming.
Typed reasoning blocks are excluded from visible assistant answers and history.
The current CLI's ACP bridge omits session listing and history replay and flattens
tools, so it is not used. Images are explicitly unavailable through this adapter.

The CLI owns encrypted credentials. The Sign in action opens its official SSO
flow. Managed macOS networks can require AccessProxy's existing Chrome login in
addition to the CLI token. A read-only preflight selects native transport or the
scoped `harness_browser.cjs` fallback before any send. The fallback executes only
same-origin MyFlicker API fetches inside Chrome; it never exports cookies. It
requires Chrome's permission for JavaScript from Apple Events and an open,
authenticated MyFlicker tab. Other platforms use native CLI authentication.
No mutation is retried when its outcome is unknown. A degraded native daemon
keeps history accessible but disables the composer until the user reconnects.
A native `disconnected` execution ends the local wait with an explicit error and
disables further sends until reconnect; it is not reported as a cancellation.
Sign-in follows a newly created official browser tab, so old code pages cannot
provide a response for a fresh login attempt.

Project `AGENTS.md` is generated from the installed registered Skill entry.
`turnConfig.cliEnv` carries the private per-connection Skill channel and registered
paths. Native default permission and sandbox behavior are retained. A remote run
is not reported as cancelled merely because the browser disconnects.

## WorkBuddy

The adapter launches the installed domestic WorkBuddy core with its product
configuration and account-scoped authentication. `ATS_WORKBUDDY_CLI` may select a
compatible executable with ACP, authenticated HTTP sessions and account APIs.
The desktop bundle launcher is version-dependent; handshake failures remain
visible and require an adapter update. This adapter does not migrate desktop
conversations, connectors or expert settings into ATS.

ACP handles initialize, authentication, new/load, live message/tool updates,
images and cancellation. The authenticated loopback HTTP API supplies the missing
ACP session list, filtered by `data/artifacts/workbuddy`; every returned cwd and
every requested ID is checked. Account status is read separately from gateway
authentication. Sign in may require the user's WeChat confirmation.

Each owned core process binds loopback with a fresh random gateway password. The
adapter never extracts the existing desktop process's gateway secret. Native host
tools are disabled; only three explicitly allowed ATS MCP tools are configured.
They use the same private Skill channel and authenticated broker for discovery,
page reads/actions, API calls and SQL. Browser disconnects cannot fall back to an
unscoped host operation. ACP filesystem/terminal requests and unexpected permission
requests are declined. Owned ACP/MCP process groups close on disconnect.

## Verification and rollback

Run Cargo tests and `python3 -m unittest discover -s
skill/recruitment-superpower/local-runtime/tests -p test_harness.py`. Browser
acceptance must additionally exercise provider selection at desktop/narrow widths,
keyboard/Escape/focus return, authentication, native history/reload and actual
model responses. Codex live tools/images/history remain part of regression.
Unavailable account/network prerequisites must be recorded as blocked, not passed.

Publish both signed Skill and native components because both contain adapter code.
Use the established release build/upload/accept/promote process, retain its prior
channel receipt and immutable package directories, and install the downloaded
artifact before production verification. ATS web rollback uses the previous
immutable web release; local runtime rollback uses its retained installation.
No provider's native conversation files or cloud sessions are removed on rollback.

The 2026-11-21 acceptance receipt is
`regression_test/acceptance/agent-harnesses-2026-11-21.json`. Codex and MyFlicker
native replies/history were exercised in production. MyFlicker's intermittent
native network loss prevented acceptance of its ATS tool read. WorkBuddy still
requires the user's WeChat confirmation; its model, tools and images must not be
reported as accepted before that authenticated verification completes.
