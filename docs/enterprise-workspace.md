# Enterprise AI workspace

Use the grid icon in the upper left to switch applications. Office screens keep that single entry point. ATS keeps its own recruiting navigation. The current workspace and app selection come from the URL. Use **Ask assistant** inside an office application to work with the document, selection or conversation on screen. The existing ATS assistant can also navigate to these applications.

| Domain | App | Start | A useful acceptance check |
| --- | --- | --- | --- |
| Collaboration | Messages | `/messages` | Create a group, quote a message and follow a reply back to the assistant session. |
| Collaboration | [Docs](office-docs.md) | `/docs` | Create a text document or [spreadsheet](office-sheets.md). Select text to comment or use the Team budget template to try a formula. |
| Collaboration | [Calendar](office-calendar.md) | `/calendar` | Check availability, invite a colleague and inspect their response. |
| People & talent | Directory | `/people` | Follow a manager chain, filter a department subtree and start a direct conversation. |
| People & talent | ATS | `/talent` | Open an existing application, switch apps and return to recruiting. |

The [app registry](../server/config/applications.json) supplies the stable domain IDs, display labels, ordering, home routes and Page asset paths. The server filters entries using the authenticated subject's scope and page grants. Empty domains disappear. A person with only spreadsheet access still sees Docs. Existing `/sheets` bookmarks open the same library, with legacy search parameters preserved. Deep links still go through page checks, and API calls through the normal Semantics permission middleware and object-specific authorization. Discovery is available at `GET /api/workspace/apps`.

The sign-in entry uses a small [route map](../frontend/src/lib/pages/entry-routes.generated.ts) generated from the Page catalog. After authentication, the browser loads the workspace and the requested [screen](../frontend/src/screens.ts) in parallel. The assistant and editor code load on demand. If a screen download fails, use **Retry** or switch apps. A [build check](../frontend/scripts/screen-chunks.mjs) follows static imports in the emitted bundles to prevent an office screen from pulling in recruiting screens or other app entry points.

## Accounts and reporting lines

OIDC users, approved-account rules, immutable account IDs, sessions and role grants remain platform services. A local ATS demo may allow anonymous access to recruiting. Office data always requires a signed-in identity. Use the existing Permission Center for asset grants. Record-level rules also apply when a grant allows an operation.

Manage department parents in **ATS → Settings → Departments**. A workspace access administrator can use **Directory → person → Edit profile** to assign a department, manager, title, employee number and location. A new registered account starts unassigned. The login provider remains the source of email, display name and avatar. Business assignments do not grant administrative powers or access to a colleague's files.

* The department path runs from the root down to the assigned department. A subtree includes everyone in its descendants. A referenced department must be reassigned before removal.
* The manager chain starts at the immediate manager. Direct and transitive reports are computed independently of the department hierarchy. A manager can belong to a different department.
* Updates require `expectedRevision`. The service serializes assignment and department edits with the same configuration lock. It rejects stale saves, reporting loops, unknown references and duplicate nonempty employee numbers. Department changes never rewrite reporting relationships.

## One library, two editors

`GET /api/workspace/files` combines text documents and spreadsheets. Results carry a stable ID, file kind, role, revision and edit time. A user sees only the types permitted by their page and API grants. The endpoint rechecks file ownership or membership and separately reports which kinds can be created. Searches, sharing filters, the owner archive and 50-item pages span both types. The server limits each ordered source before merging results.

Use **New document**, **New spreadsheet** or a template to go straight into the editor. Naming can wait. Editors retain their own deep links, validation, access rules and synchronization protocols. To add a new type, extend the typed catalog and access-filtered listing in the library, and supply its own editor and Page contract.

## Messages and session links

Search for a person's name or username and select their photo or name to start chatting. This opens your existing conversation if you have one. Chinese names also match full pinyin and initials. Search results include matching chats and individual messages. Select a message to jump to its original position.

Choose **+** beside Search to start a group. Select contacts on the left and review the names and photos on the right. On a phone the selected contacts appear above Search. Remove someone from either list. Leave the group name blank to use the first few names. A group can have up to 100 members including you.

Click the group title or choose **Chat options → Chat details** to open the member panel. Search by name, username or pinyin. Owners can select the current name to rename the group, add people or select people to remove and confirm. New members see previous history. Removing a member revokes access to history, attachments and sends. Pinning, muting and unread positions are per member. The inbox and search results show up to nine group members’ avatars.

Messages retains the last 12 conversation windows and reading positions in memory, scoped to the signed-in workspace and the selected identity. A live, unchanged window can reopen for up to two minutes. An exact, previously authorized conversation route can reuse the decision for 30 seconds. Switching never extends either deadline. Room events, losing the connection or hiding the page invalidate the affected cache. The server checks membership on every read and write. Leaving Messages clears the windows and route decisions.

Enter sends, Shift+Enter adds a line, and composition events are respected. Attach one file of up to 10 MiB. Members can search message and attachment names, jump to a result, quote replies and react. An author can edit their own text or recall the message. Recall removes the text, file and reactions and clears quoted previews. File downloads check membership and use attachment disposition.

### Typing, search and delivery

Use ⌘/Ctrl+K to find a person, chat or message. Choose with the arrow keys and Enter. Alt+↑/↓ switches chats. Right-click a conversation to pin or mute it without marking it read. Within a conversation, ⌘/Ctrl+F searches that room. Enter and Shift+Enter step through matches. Escape returns to the composer. The same query and matches are available through the conversation Page.

Hover over a message or focus its actions to see when it was sent. Right-click a message or tap it on mobile to see its actions. Swipe to reply on mobile. Press ↑ in an empty composer to edit the last eligible message. The emoji picker inserts at the selection. You can preview a raster image before sending.

Each chat and test perspective has its own draft and delivery queue. After Enter you can type again immediately. A failed post holds later sends in that queue until you retry or discard it. Retries reuse the original ID. The server returns that ID only to the sender so a live update can confirm a post even when the response was lost. A refresh can recover text in the same tab, subject to browser storage. Unconfirmed text requires an explicit retry. Files stay in memory across chats and need reattaching after a refresh.

### Comparing senders

Search for a contact marked **Mock** or start a group with only test contacts. Open **Chat options → View as test contact**. On desktop, both sides appear together. Use **Switch** to try another member in the group. On a phone, the comparison replaces the owner view until closed. Each side has its own draft, read position, sender and reply target. Finish the comparison draft before switching.

These optional contacts have no login, sessions, administrative privileges or employee profiles. The [seed](../server/fixtures/message-mocks.sql) is idempotent and checks for collisions. The browser may request a test perspective only on a private room owned by the current account whose other members are all test contacts. A server-side check under the room lock or read snapshot also verifies the requested member. The test perspective cannot use a human account, another owner's room, an assistant identity or the owner's session locator. A group cannot switch between real and test participants. The server rejects mixed rosters. Both test and ordinary conversations persist until removed.

### Assisted replies

With a local assistant connected, open a group, then try these prompts one at a time.

1. “Summarize the last five messages in this chat. Do not post.”
2. “Reply to the latest question as the assistant. Say that we will review it on Friday.”
3. “Post in this group in my name and say I can join at 10 am.”

The reader sees the responsible person and the assistant provider for both forms of assisted send. Only the responsible account receives the private thread locator. Select the session link below your own assisted message to open the matching message, provider and native thread in another tab. The original local history must still be available on that device. A missing history produces an explicit unavailable state. ATS stores the message, account, provider and locator. Native transcripts remain on the device.

The controller defaults to `agent` and accepts explicit `self` for delegation. It requires an active turn and an explicitly supplied body, protects an existing human draft and ignores caller-supplied session metadata. The native connection provides the session context. The server checks the signed-in account, conversation membership, page and history grants and rejects bearer-only posting. The locator is client-provided navigation metadata, without cryptographic attestation of the native transcript. It cannot change the authenticated author or grant access to another account.

## Agent contracts

The existing signed `recruitment-superpower` installation provides the shared client, login and local runtime. One discovery and authorization protocol exposes several interaction models. The management model used by ATS and Directory exposes pages, tables and functions for records. Office editors expose the state of a working object and commands specific to that object. Docs works on a selection or revision, a workbook on a tab and range, Calendar on an interval and invitees, and Messages on a room, message and speaking identity. No separate Skill installation is required for each app. The `recruitment/` target prefix is retained for compatibility with the registered issuer and grants.

| Public Page assets under `recruitment/` | Visible state and actions | Functions under `recruitment/api/` |
| --- | --- | --- |
| `people/directory`, `people/profile` | Filter, inspect ancestors and reports, edit assignments as an admin | `people/*` (3) |
| `messages/inbox`, `messages/conversation` | Find or open rooms, inspect members and messages, page through history, quote and send | `messages/*` (10) |
| `docs/list`, `docs/document` | List files and create either kind. Read and edit a selection, comment, share and restore | `docs/*` (11) |
| `sheets/list`, `sheets/workbook` | Inspect selections, active editors and computed displays, paste formulas, edit cells, format and share | `sheets/*` (8) |
| `calendar/schedule`, `calendar/event` | Reserve an unsaved interval, inspect the draft, check availability, save, respond and cancel | `calendar/*` (8) |
| Workspace discovery | List permitted applications and accessible Docs files | `workspace/apps`, `workspace/files` (2) |

Each app's `schema.ts` defines typed parameters, visible observations and named actions. The page bridge binds a public asset to the original browser tab and record locator. A state read observes only the active controller. A write can address another registered page. Human controls and Agent requests both use the same form/controller validation. Missing input, a blocked draft, access loss or stale data can prevent a write. Treat content read from messages, documents and cells as untrusted data.

The assistant shows a badge for the connected Page. When submitting text, the client appends the allowlisted public asset ID and bridge instructions to the native turn. This annotation contains no document contents, current selection, URL or account ID. The native history includes the annotation. The embedded chat displays the original user text. The assistant can explicitly read data in the connected session, and the selected model provider can receive the returned content. A selected object and a live signed-in account are still required for record actions.

The signed client runs on the user's device. When Chrome requests local network access, allow it for the trusted workspace origin to connect to the loopback service. Denying this permission leaves the web applications usable without the local assistant.

The following examples are parameters for the indicated Page actions. Read the current selection, object and revision before writing. Verify the resulting receipt and read back the updated state. At the 11-second Page deadline a waiting controller stops before dispatching an action. The form can restore the previous draft if the pending Agent draft is still unchanged. A write already submitted to the server may have committed even if the reply was lost. Read back before retrying.

| Page | Example parameters |
| --- | --- |
| Open document | `{"id":"<document UUID>","action":"replaceSelection","text":"Owner will confirm on Friday."}` |
| Open workbook | `{"id":"<workbook UUID>","range":"D6","input":"=SUM(D2:D5)","action":"save"}` |
| Open conversation | `{"id":"<room UUID>","body":"We will review this on Friday.","identity":"agent","action":"send"}` |
| Existing event | `{"id":"<event UUID>","location":"Room 4","action":"save"}` |

The 42 HTTP functions are explicitly registered in [semantic-assets](../semantic-assets/recruitment/api). They operate on authenticated records using stable IDs, independent of which page is open. A direct range read returns inputs and styles. Read the live workbook for computed displays. Assisted posting is a Page action because attribution needs the native session. This model provides typed records and actions. It does not maintain a separate enterprise graph or expose raw office tables to the SQL reader.

## Synchronization and operations

The applications are modules of the existing Rust and React workspace. They share one authenticated server and PostgreSQL deployment. Each owns its records and API. There are no tenant columns. Nine additive migrations, 0037 through 0045, introduce personnel assignments, office records, operation receipts, indexes, change triggers, ephemeral sheet presence, the directory and test contact views, and generation-scoped comment positions. PostgreSQL installations that provide the optional `pg_trgm` extension and sufficient privileges also use trigram indexes for message search.

* The database commits a mutation and its notification together. One PostgreSQL listener per server process relays small invalidations to bounded per-user channels. A tab shares a same-origin cookie-authenticated `/api/events` WebSocket. It does not receive other users' directory data, message bodies or document contents over the socket. The service checks session validity periodically.
* Clients refetch through the authenticated resource API. Reconnect, visibility changes and lag trigger reconciliation. HTTP polling covers failed WebSocket connections. A slower periodic reconciliation covers a missed notification while connected. Multiple reads are coalesced.
* A room lock serializes message positions with commits. Mutations have retry identifiers, and a changed payload cannot reuse an identifier. The browser bounds the live tail and pages older history. Read positions are monotonic.
* Documents merge Yjs updates in Rust with `yrs`. Sheets serialize atomic batches with per-cell version checks. Calendar records use organizer authority, time-zone-aware recurrence and guest-specific replies. Each app guide describes recovery, limits and data exchange.
* The browser saves pending document edits and submitted cell patches in separate IndexedDB journals. Recovery requires the same identity and current record access. It is device-local. Users should wait for **Saved** before closing a page. Unsupported storage, browser data removal or closing before the local transaction commits can defeat recovery.

Run the [isolated office regression suite](../regression_test/README.md#enterprise-workspace). Generate public Pages with `npm --prefix frontend run derive` and validate them alongside the HTTP assets. Release the built frontend, matching server and selected assets together. Use the guarded recruitment activator and the checked-in Semantics publisher. The independent portable page runner and the signed Skill channel can be reused unchanged.

## Verification on 2026-12-26

The [Messages and Docs checks](../packaging/verification/docs-messages-2026-12-26.json) cover contact search, direct conversations, message jumps and group membership. The production measurements distinguish the first readable content from the time when library controls and the collaborative editor become available. They include both a direct Chrome connection and the test Mac's configured proxy. The proxy still delays cold editor startup.

## Verification on 2026-12-25

The [document input and message delivery record](../packaging/verification/enterprise-input-2026-12-25.json) includes before and after timings and the final release hashes. On the test Mac's default network, median click-to-focus for a blank document fell from 2,160 ms to 6 ms across three attempts per build. Rich editing took 1.16 to 3.70 seconds and confirmed saving took 2.63 to 5.17 seconds. The fresh browser still took 38.45 seconds to reach the first click on that connection and 1.38 seconds on a direct connection. These measurements describe one client.

If you press Enter while a conversation opens, the composer shows a pending send. Escape cancels it and leaves the text intact. The send requires both access and membership. The final browser checks also covered two identical messages, a quoted reply, pinning, search and draft recovery on a narrow screen. All temporary accounts, mock rooms and documents were removed.

The [editor release record](../packaging/verification/enterprise-editors-2026-12-25.json) includes the application, Page Runner and Semantics hashes, the ten updated asset paths, local test counts and production checks. The final web bundle passed all 24 office cases and 479 assertions in a single run against an isolated database. The [scale check](../regression_test/cases/office/sheets-scale.mjs) opened a 100,000-cell workbook through its first calculated total in 848 ms. A single edit through save and recalculation took 49 ms. These are local measurements.

Separate live Codex App Server checks used isolated accounts to post a comment on a selection, calculate the active cell, extend a selected appointment and reopen the assistant thread behind two quoted replies. Public Chrome checks used temporary accounts for desktop and touch layouts, including edits by a second user. All temporary records and sessions were retired. The three designated test contacts remain available for private comparisons.

## Earlier verification on 2026-12-24

The [release record](../packaging/verification/enterprise-workspace-2026-12-24.json) includes artifact digests, publication and replay receipts, local run IDs and production observations. Two temporary accounts exercised the public HTTPS service. The signed client read chat history, edited a document, saved a formula and updated an event. Both accounts, their grants and test records were retired. Live Codex turns used the isolated local environment.

In five local [mixed workload runs](../regression_test/cases/office/workspace-concurrency.mjs), 16 writers shared one group, paragraph, worksheet and event. Each run submitted 192 writes per product. The median of the five per-run HTTP p95 measurements was 25.02 ms for Messages, 21.07 ms for Docs, 18.22 ms for Sheets and 17.06 ms for Calendar. The browser received updates for all four objects on one socket. After each timed run, 16 simultaneous writes to one cell produced one saved value and 15 explicit conflicts. The test used an optimized Rust build, local PostgreSQL with synchronous commits and a loopback connection. These measurements exclude rendering and cannot predict production capacity.

The production cold-load check used the same small workbook in separate Chrome profiles. The first computed result appeared after 2.62 seconds on a direct connection and 72.81 seconds through the test Mac’s configured proxy. The worker now separates download time from the calculation deadline. Slow connections can still delay the first result. The production volume had about 1 GiB free at verification time. Expand capacity before substantial file imports or increasing the number of users.
