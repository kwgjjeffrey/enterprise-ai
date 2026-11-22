# Local Agent providers

**Repair status (2026-11-22): MyFlicker native sending recovered; final packaged
browser acceptance follows the 0.2.59 update.** Kit's existing company VPN was
disconnected. Connecting it restored native API JSON and the existing daemon's
authenticated WebSocket without another login or restart. The installed 0.2.58
script received hello and restored the same exchange in a new process. Browser
verification then found a transient native history-read failure after a completed
send. The 0.2.59 candidate retries only explicitly allowed reads, never writes,
and fixes continuation to pass session or project exclusively. Its source probe
passed two hello turns in one native session and complete history after reconnect.
The production ATS page received a real WorkBuddy
hello after idle, restored the same exchange after reload/upgrade without login,
and executed real ATS contract/state reads (`ok: true`). The installed script
also confirms a completed reply and the same native history in a new process.
Earlier MyFlicker HTTP login HTML / WebSocket 302 evidence remains in
`regression_test/acceptance/agent-harnesses-repair-2026-11-22.json` for exact
verification boundaries, retained failures and unverified UI checks. The earlier
failed receipt remains in `agent-harnesses-2026-11-22.json`.

ATS has one `ats-daemon`, listening on loopback 4184. Its provider driver selects
the Codex adapter or an owned JSONL adapter process for MyFlicker / WorkBuddy.
Those adapters connect to the vendors' native runtimes; they are not separately
installed ATS services. MyFlicker's native daemon and WorkBuddy's task service
belong to those products. The unrelated legacy `com.kuaishou.omni-beta` launchd
service was disabled and booted out at the user's request. KeepAlive remains in
its preserved plist, but launchd's disabled override prevents automatic relaunch.
Recovery, if explicitly requested later: `launchctl enable gui/$(id -u)/com.kuaishou.omni-beta`,
then bootstrap its original `~/Library/LaunchAgents/com.kuaishou.omni-beta.plist`.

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
Native history/status reads can fail after a successful send. Only the exact
allowlist of read commands is retried (three attempts, same transport, bounded
command deadlines). Persistent errors identify the read stage and direct a
reconnect; no send, stop, registration or authentication request is replayed.
New sends use `--project`; continuation uses only `--session`.
Sign-in follows a newly created official browser tab, so old code pages cannot
provide a response for a fresh login attempt.

Project `AGENTS.md` is generated from the installed registered Skill entry.
`turnConfig.cliEnv` carries the private per-connection Skill channel and registered
paths. Native default permission and sandbox behavior are retained. A remote run
is not reported as cancelled merely because the browser disconnects.

## WorkBuddy

The adapter asks the signed-in WorkBuddy desktop's native task sidecar to launch
one owned UUID core with its product configuration and native encryption
bootstrap. It does not copy desktop keys/tokens or invoke ACP authenticate,
which would log out the working desktop account. The current macOS sidecar
protocol is version 6 (bundled CLI 2.176.0); incompatible versions fail visibly.
The task service must already be running: open a local task in WorkBuddy if it
has not started. This prerequisite is distinct from signing in again. `ATS_WORKBUDDY_CLI` may select a
compatible executable with ACP, authenticated HTTP sessions and account APIs.
The desktop bundle launcher is version-dependent; handshake failures remain
visible and require an adapter update. This adapter does not migrate desktop
conversations, connectors or expert settings into ATS.

ACP handles initialize, new/load, live message/tool updates,
images and cancellation. The authenticated loopback HTTP API supplies the missing
ACP session list, filtered by `data/artifacts/workbuddy`; every returned cwd and
every requested ID is checked. Account status is read separately from gateway
authentication, and the owned core must confirm that its native access token is
available. ATS directs account login to the desktop account menu and preserves
an existing sign-in.

Each owned core process binds loopback with a fresh random gateway password. The
adapter never extracts the existing desktop process's gateway secret. Native host
tools are disabled; only three explicitly allowed ATS MCP tools are configured.
The ATS MCP server declares `defer_loading: false` so those tools are directly
visible without a host ToolSearch tool. A polite text promise to use tools is
not acceptance: verify actual tool calls and broker results.
They use the same private Skill channel and authenticated broker for discovery,
page reads/actions, API calls and SQL. Browser disconnects cannot fall back to an
unscoped host operation. ACP filesystem/terminal requests and unexpected permission
requests are declined. The owned sidecar worker is stopped by its UUID and expected runtime ID on
disconnect, and its exit is checked. Existing desktop workers remain untouched.
ACP uses the authenticated loopback HTTP connect/SSE transport; JSON and SSE
responses are bounded, and failed writes clear pending RPC state. The HTTP
connect/header deadline is removed from the established SSE socket, because
native ACP sends no idle heartbeat. A closed event stream immediately disables
sending instead of leaving a composer backed by a dead reader. Probe with
`--send-hello --idle-seconds 40` to cover this regression; immediate sends alone
missed the defect in 0.2.56.

## Verification and rollback

Run Cargo tests and `python3 -m unittest discover -s
skill/recruitment-superpower/local-runtime/tests -p test_harness.py`. Browser
acceptance must additionally exercise provider selection at desktop/narrow widths,
keyboard/Escape/focus return, authentication, native history/reload and actual
model responses. Codex live tools/images/history remain part of regression.
Unavailable account/network prerequisites must be recorded as blocked, not passed.

Publish the changed signed component. This repair changes only the Python Skill
adapter; reuse the unchanged verified native component manifest.
Use the established release build/upload/accept/promote process, retain its prior
channel receipt and immutable package directories, and install the downloaded
artifact before production verification. ATS web rollback uses the previous
immutable web release; local runtime rollback uses its retained installation.
No provider's native conversation files or cloud sessions are removed on rollback.

The 2026-11-21 acceptance receipt is
`regression_test/acceptance/agent-harnesses-2026-11-21.json`. Codex and MyFlicker
native replies/history were exercised in production. MyFlicker's intermittent
native network loss prevented acceptance of its ATS tool read. WorkBuddy still
had pending authentication at that time. The subsequent failure is **not**
explained by asking the user to scan WeChat again; the credential problem below
was reproduced after desktop login.

## Failed hello probes on 2026-11-22

Run the installed adapter directly, in its existing dedicated ATS workspace:

```sh
python3 regression_test/support/probe_agent_harness.py myflicker --send-hello
python3 regression_test/support/probe_agent_harness.py workbuddy --send-hello
```

For MyFlicker continuation coverage, add `--follow-up-hello`. It sends a second
hello only after verifying the first completed exchange, then requires two
persisted user hello messages and their replies after reconnect.

Each invocation sends only once. A nonzero exit means acceptance failed. A zero
exit requires a completed native assistant reply, the hello and reply in native
history, then a new process listing the same session and restoring that exchange.
Without `--send-hello`, the script only checks listing/history and cannot accept
the full exchange. It never logs in, logs out, copies tokens or deletes provider
conversations. Native providers retain these diagnostic conversations. Do not
repeat a timed-out send until checking its native session; no automatic transport
fallback or resend is performed.

Observed results:

- **MyFlicker 2.261119.2:** hello fails during native project registration, with
  `mapRawProject: server returned null/undefined project data`. No reply or
  accessible ATS session was obtained. `project list` returned `[]`; this is not
  proof of an empty account. `doctor net --json` reported `loggedOut: true` and a
  control WebSocket HTTP 302; the desktop showed a VPN connectivity warning.
  Native daemon health still reported `healthy` while `ws_connected` was false.
  The adapter's current readiness check therefore produces a false positive.
- **WorkBuddy bundled CLI 2.176.0:** the authenticated scoped session-list API
  works. Both ATS ACP and the official CLI's direct `--print hello` fail with
  `Authentication required`; neither returns an assistant answer. The desktop
  remains signed in. The CLI's account-status API says authenticated, but its
  `_codebuddy.ai/getUserInfo` returns account information without an access token.
  Native logs identify `AtRestEncryption ... category=missing-key role=cbc` and
  `hasSession=true hasAccessToken=false`. Credentials are saved but unavailable
  to the independently spawned process; another login is not a verified fix.
  Immediately loading history after that failed send also fails authentication.
  After restarting the owned process, its native list includes the new session
  and history replays the user hello (one message, zero assistant messages).
  This proves limited native persistence, not a successful conversation.

The WorkBuddy native ACP `authenticate` implementation logs out an existing
session before starting login. Do not use it to diagnose or repair this missing
key condition: it can disturb the user's working desktop authentication. The corrected desktop adapter no longer calls that method. The repair uses
the native desktop task-service delegation path described above. Copying encrypted account files or repeatedly requesting login does
not establish that path. Private desktop sidecar bootstrap mechanisms are version
dependent; the version-6 path has now passed the source hello/reconnect probe. The public ACP specification does not
require third-party clients to manufacture private identity envelopes:
https://cloud.tencent.cn/document/product/1831/137025 .

No provider runtime or frontend fix is claimed or published by this diagnostic
update. Recover MyFlicker's network/auth prerequisites, repair WorkBuddy's
credential delegation, and require successful reply plus history after reconnect
before claiming either integration usable. Browser/provider controls alone are
insufficient evidence, even when their UI regression case passes.

## Process separation

ATS browser chat uses the installed `ats-daemon` on loopback port 4184 and this
Skill adapter. It does not invoke an Omni daemon. The unrelated repeated
`omniassistant-ea.staging.kuaishou.com/link-device` tabs on this device were
traced to the pre-existing macOS launchd service `com.kuaishou.omni-beta`:
its login times out, exits and KeepAlive restarts it. That service and its
configuration were not modified as part of this repair. Omni UI component
selection rules do not imply any runtime or authentication dependency here.
