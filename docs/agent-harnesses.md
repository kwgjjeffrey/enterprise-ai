# Local Agent providers

**Current acceptance: failed (2026-11-22).** The installed MyFlicker and
WorkBuddy adapters do not currently pass a real hello/reply/history exchange.
The earlier deployment receipt is historical evidence, not a usable-provider
acceptance. See `regression_test/acceptance/agent-harnesses-2026-11-22.json`.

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
had pending authentication at that time. The subsequent failure is **not**
explained by asking the user to scan WeChat again; the credential problem below
was reproduced after desktop login.

## Failed hello probes on 2026-11-22

Run the installed adapter directly, in its existing dedicated ATS workspace:

```sh
python3 regression_test/support/probe_agent_harness.py myflicker --send-hello
python3 regression_test/support/probe_agent_harness.py workbuddy --send-hello
```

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
key condition: it can disturb the user's working desktop authentication. The
current ATS button still uses that method; this is an unresolved adapter defect.
The durable fix needs a supported authenticated desktop delegation/launch path,
or an explicitly separate CLI identity with clearly separate account/entitlement
semantics. Copying encrypted account files or repeatedly requesting login does
not establish that path. Private desktop sidecar bootstrap mechanisms are version
dependent and have not been accepted here. The public ACP specification does not
require third-party clients to manufacture private identity envelopes:
https://cloud.tencent.cn/document/product/1831/137025 .

No provider runtime or frontend fix is claimed or published by this diagnostic
update. Recover MyFlicker's network/auth prerequisites, repair WorkBuddy's
credential delegation, and require successful reply plus history after reconnect
before claiming either integration usable. Browser/provider controls alone are
insufficient evidence, even when their UI regression case passes.
