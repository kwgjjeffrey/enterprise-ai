# Local Agent providers

ATS runs one Rust `ats-daemon` on loopback 4184. Its provider adapters connect to
Codex App Server, MyFlicker ACP, WorkBuddy ACP and Orca Server. There is no
Python harness relay, provider adapter in the distributed Skill, or ATS service per
provider. The Skill contains business operations. The daemon owns chat transport.

The former MyFlicker `flick` cloud control-plane route was the wrong integration
and is removed in bundle 0.2.60. That release also added an unnecessary ATS MCP tool
layer; it failed the production MyFlicker tool check and was rejected. Bundle
0.2.61 removes it and shares Codex's original
injected Skill instructions and environment across adapters. Its first browser
Skill check exposed a native permission request that omitted raw arguments;
0.2.62 resolves the current session's preceding tool-call event, but that CLI also
omits raw arguments from the initial event. Bundle 0.2.63 (runtime 0.2.26,
Skill 0.2.62) maps its native execute title/read locations before permission and
consumes WorkBuddy POST event streams live, so tool approval cannot wait for the
turn to finish. Its browser-fetch
fallback and Python adapters were deleted. Historical failure receipts remain in
`regression_test/acceptance/agent-harnesses-2026-11-22.json` and
`agent-harnesses-repair-2026-11-22.json`; those releases do not establish acceptance
of the replacement. Source Rust probes passed both providers' two-turn hello,
scoped session listing and identical persisted history after reconnect. Packaged
production browser acceptance is recorded separately after publication.

## Orca Server

Select Orca in the assistant. The local daemon starts the installed Orca CLI
with `serve --bind 127.0.0.1 --port 0 --refuse-public --no-pairing --json`
on demand and reuses one private server in `$RECRUITMENT_HOME/data/orca`.
It uses the authenticated Unix socket in the private discovery file. The server
keeps its own sessions. The browser receives neither the runtime token nor an
Orca endpoint. The website stores only explicit references and attribution.

For a separately managed local server, set `ATS_ORCA_USER_DATA_PATH` on the
daemon to its profile directory. The daemon will neither start nor stop that
server. New chats use Orca's enabled default if available, then Codex or Claude
Code in that order. Set `ATS_ORCA_AGENT=codex` or `ATS_ORCA_AGENT=claude` to
pin the choice. Install and sign in to the selected CLI locally. A first launch
can require downloading Orca's runtime.

The adapter targets Orca Runtime protocol 3 with structured sessions (verified
on 1.4.324). It creates a folder project for `data/artifacts/orca`. Only native
agent tabs with an ATS session ID in that exact local workspace can be listed,
read or resumed. `session.tabs.list` includes dormant chats after a restart.
The daemon calls `agentSession.create`, `send`, `history` and `cancel`, plus
the scoped attachment API. It polls the tail every 350 ms during a turn,
matches the originating user operation and upserts revised messages and tools.
History walks older pages using Orca's cursor. Writes carry the runtime fence,
a unique operation ID and the canonical payload fingerprint. Ambiguous writes
are never retried automatically. Interactive permission requests stop the turn
without automatically granting access. The per-turn browser channel is keyed
by Orca's injected session ID and removed when the turn ends.

Use `ats-daemon --probe-agent orca --send-hello` for two real exchanges and
a reconnect check. The browser case is `ats.chat.orca`.

## Ownership and connection

`chat.rs` owns the browser socket, tab lease and broker operation lifecycle.
`codex.rs` connects directly to Codex App Server over stdio as before; Python is
only an interpreter for installed business Skill commands, not its transport.
`harness/` owns native ACP framing, pending requests, replay ordering and events.
It contains separate MyFlicker and WorkBuddy launch/auth adapters with a shared
ACP implementation. It never stores history in ATS SQLite or browser storage.

The provider selector and URL carry provider IDs and native conversation IDs.
Every list and load is scoped to `data/artifacts/<provider>`. Unknown IDs are
rejected before loading. Other projects and desktop conversations are not exposed.
Switching closes the owned native connection. Pending sends are never retried
following a timeout or disconnect. Native thought chunks are not visible answers.

## MyFlicker

The daemon starts the installed **`myflicker acp` terminal** directly, over stdio.
It does not invoke the unrelated `flick session/project` cloud-management commands,
call MyFlicker cloud session APIs or use Chrome cookies/Apple Events. Discovery
uses PATH, standard installation paths and nvm installations with matching Node;
`ATS_MYFLICKER_CLI` may explicitly choose a compatible terminal executable.

The installed terminal verified here is `@myflicker/cli` 0.3.16. ACP advertises
`session/list`, `session/load`, live text/tool events and image input. Listing and
history replay come from the terminal's own local store (this installed version
uses `.codeflicker/projects`). No copy or second index is created. ATS conversations
created by the removed cloud route are separate native product sessions; they are
not silently migrated into, or deleted from, the terminal store.

The terminal owns its existing login and inference network. ATS authentication,
send, list and history transport goes only to this local process. Model inference
may require whatever network the terminal itself normally requires. A cloud
control-plane VPN is not an ATS session/history dependency. Actual hello replies,
not successful initialization alone, establish send acceptance.

## WorkBuddy

The Rust adapter asks the signed-in desktop's native task sidecar (protocol 6,
bundled CLI 2.176.0) to create one owned UUID runtime with its credential bootstrap.
It never copies desktop tokens/keys or calls ACP authenticate, which can log out
the desktop. The task service must already exist: open a local task in WorkBuddy
if necessary. ATS checks ownership of the local sidecar metadata/socket and verifies
the owned core has native account credentials without recording their values.

ACP connects to authenticated loopback HTTP/SSE; its account and scoped session
list APIs are also loopback. The connection gets a new random gateway password.
Only connection establishment has a deadline; a valid idle SSE stream is retained.
A closed stream disables sends and fails pending requests. Disconnect deletes its
ACP connection, stops only its owned UUID/runtime and verifies process exit.

## Shared instructions, Skill calls and history

`agent_context.rs` is the single source for the original Codex instruction text
and four environment values: `RECRUITMENT_SKILL_DIR`, `RECRUITMENT_PYTHON`,
`RECRUITMENT_HOME`, `ATS_PAGE_BRIDGE`. It injects the installed root Skill in full,
its registered path and configured interpreter. Codex receives these through
App Server developer instructions and shell environment policy; the other native
runtimes receive the same instruction text and environment through their own
supported startup options. They do not rediscover or invent a replacement Skill.

Agents use their native read/terminal capabilities to execute the existing
Superpower Python entry scripts. Those scripts use the existing private file
channel and broker bound to the browser. Python is the business Skill's existing
CLI interpreter, not a chat adapter. No ATS MCP server or replacement business
tool API is registered. Native ACP permission requests are matched to the current
session and native call ID, including MyFlicker's argument-free permission request.
They can approve one existing
installed Skill command or a Skill/context read. An `&&` chain checks every
invocation separately; other shell composition and unrelated host commands are
declined. `python3` is accepted only when PATH resolves it to
the configured Skill interpreter. The daemon does not execute these shell commands.

ACP replay chunks and responses are processed in wire order: history completes
only after preceding messages are delivered. Live tool updates retain one native
call ID and its inputs/results. Read/send operations serialize per connection;
cancellation bypasses them. The browser uses the existing shared artifact renderer.

## Verification and release

Run `cargo test -p ats-daemon --locked` and the component-source audit. Probe the
installed native adapters using:

```sh
"$HOME/.local/share/recruitment-superpower/current/skill/local-runtime/bin/ats-daemon" --probe-agent myflicker --send-hello
"$HOME/.local/share/recruitment-superpower/current/skill/local-runtime/bin/ats-daemon" --probe-agent workbuddy --send-hello
```

Set `RECRUITMENT_PYTHON` to the configured business Skill interpreter when invoking
the binary directly. The optional `regression_test/support/probe_agent_harness.py`
wrapper only launches this Rust diagnostic; it implements no adapter.
Explicit hello mode sends two turns in one owned conversation, then starts a new
native connection and requires the same session plus two persisted user/assistant
exchanges. WorkBuddy includes a 40-second idle before sending. Diagnostic native
conversations remain owned by their providers. Read-only mode cannot accept sends.

Build signed immutable runtime and Skill artifacts from clean committed HEAD,
publish/accept/promote the configured channel, install through the registered
Skill and verify the production browser: provider switch, actual reply, local
history after reload, real existing Skill contract/page-state command results and Codex regression.
Keep failed evidence and distinguish script acceptance from browser acceptance.

The unrelated pre-existing `com.kuaishou.omni-beta` launchd service was disabled
and booted out at the user's request. Its disabled override defeats KeepAlive;
ATS does not connect to it. Its original plist is retained for explicit recovery.

Bundle 0.2.63 was installed and verified against the production browser on
2026-11-22. Both providers returned real hello replies, listed native sessions and
restored conversations after reconnect/reload. Both existing contract/page-state
commands succeeded with q=""; the published binary resumed these histories and
returned another hello without logging in again. Codex App Server hello and
reload history also passed. The business Skill root/action/semantics/builder
sources are unchanged from before provider integration. The exact native IDs,
failed attempts, release checksums and test scope are recorded in
`regression_test/acceptance/agent-harnesses-rust-2026-11-22.json`.

The final 0.2.63 cleanup audit found stale owned WorkBuddy workers. Bundle
0.2.64 (runtime 0.2.27, Skill 0.2.63) stops the exact owned native worker before
closing ACP, preventing a pending DELETE from outliving a short diagnostic.
A source diagnostic verified no additional worker remained; stale ATS workers
were stopped without changing native desktop sessions.

The installed 0.2.64 binary passed both two-turn native hello/reconnect probes.
The production browser restored those MyFlicker messages and resumed WorkBuddy
without login. Probe and verification-browser WorkBuddy workers were released;
the separate active user Chrome connection retained its one native worker.
There is one ATS Rust listener. Root Skill and business sources remain unchanged.
