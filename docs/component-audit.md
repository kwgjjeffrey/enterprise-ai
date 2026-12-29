# ATS component audit — 2026-11-13

## Direct Docs block edits — 2026-12-29

The standalone Omni Builder guide was unavailable. We checked the tracked source manifest, AutoInput, Tabs and SemanticControl. This change adds no field, control or dependency. Open still presents WorkbookView or TaskView in the existing shadcn dialog backed by Base UI. A page request uses the same useWorkbook or useTasks controller, validation and source permissions. It reuses the open form for that file or binds the requested source in the background. Each request checks the block position, kind and source ID. A successful write refreshes the preview from the source. A competing request cannot replace a pending human edit.

In Dev Suite run `20261229T020731Z-18d535a2`, round 4 passed seven Chrome cases with 119 assertions. The [direct block case](../regression_test/cases/office/docs/direct-blocks.mjs) covers a write before readBlock, two distinct workbooks, preserved focus and caret, a pending formula, an independent task update and a narrow reload. The release build passed the component source and forbidden control checks, TypeScript, semantic checks and 95 Office, page, component and prompt tests.

Release `docs-direct-737484058c` and the published document actions were checked in production with disposable accounts, an authenticated daemon, Codex App Server and scripted model responses. A collapsed sheet recalculated A2 to 326 after A1 changed to 325. Task creation, title and status changes persisted after a fresh load without opening a dialog. A viewer could not edit a sheet, read it after revocation or read a private list. Manual insertion timed out once. The repeat passed at 1380 and 390 px, including Open, cell edits, keyboard status selection, Escape, saving and reloading. Temporary accounts and source files were removed.

## Document blocks and shared dialogs — 2026-12-29

The installed Omni Builder entry was unavailable. We checked the tracked Omni source manifest, AutoInput and the navigation, portal and field adapters. Omni Tabs and SemanticControl still handle source type, search, names, destination, native cell edits and task fields. A command opened at a collaborative caret needs editor selection tracking and command dispatch. The Docs editor uses Tiptap FloatingMenu and BubbleMenu with the existing Base UI Popover and Combobox pattern, shadcn Tooltip previews and the shared Dialog. The component inventory covers 150 JSX modules with 15 verified mother sources. No additional dependency was needed.

On `/docs/:id`, the slash menu and empty-line button share one command list. Tiptap owns the formatting and Yjs positions. The document stores only source kind and ID for a preview. The expanded editor uses the existing workbook or task list component with an explicit record ID and a private binding. Both native routes and the contained editor use the same form, validation, projection, revision checks and persistence. The document controller checks node position, kind and ID before dispatch and again before applying a write. File access and membership management remain on the original file.

Chrome checks at desktop and 390 px covered keyboard and pointer selection, hover examples, empty search, Escape and focus return, creating a new task list, linking a sheet, editing both in the expanded native editors inside Docs, task status selection, reading the originals, formula recalculation and a fresh load. Formatting checks covered headings 1–4, lists, a checklist, quoted text, bold, italic, underline, strikethrough, code, a divider and a table. A held update reproduced a lost second heading. Human formatting now runs on the document save queue while an Agent still waits for a receipt. A separate account with document access could neither read a private list nor write to a view-only workbook. Revoking sheet access cleared the open preview. A stale task change and a mismatched block position were rejected.

The shared action footer previously assumed a 16 px inset while Docs used 22 px. Its default rule inherited the text color. The base border now uses the theme token and the footer shares the panel inset without a second background, rule or negative margin. The seven consumer components are Docs LibraryTree, Sheets Import and Dialogs, task list Import and Dialogs, Messages MessageRow and workspace Applications. Browser checks included folder creation, duplicate-name errors, rename, nested moves, removal, keyboard destination selection, disabled submissions, focus return, invalid task import, CSV and task import, rename and reload. The edit and recall checks used a single-member test room. A pending draft exercised the navigation warning at both widths. Footer edges and 36 px action heights were measured in Chrome.

Dev Suite run `20261229T002902Z-e15b7fe6` round 4 passed 12 selected cases with 196 assertions. Round 6 repeated five affected cases, including the new consecutive-format regression, with 58 passing assertions. The latest evidence across 13 cases contains 199 passing assertions. Release `ed57244` passed TypeScript, 43 Office, 16 page, 8 component and 28 prompt tests, semantic derivation and audit, Vite and source packaging. All 898 deployed files in the frontend, web and page-source manifests matched their checksums.

Production verification used two disposable identities. The published Docs page definition exposed the new actions through the authenticated catalog. Its selective publication took 7.095 seconds and an identical replay took 0.702 seconds with no changes. A separate local runtime and Codex App Server used a deterministic model response fixture with the real authenticated page CLI, production browser and HTTP API. Reading, changing and recalculating a workbook, creating and editing a task, formatting a phrase, reading its bold state and removing the references preserved the original files. The browser received live delta and completion events. The test identities, grants and data were removed.

## Docs folders and linked previews — 2026-12-28

The standalone Omni Builder skill was unavailable. The in-repo Omni manifest, AutoInput sources and builder guidance were checked before selecting controls. The existing `SemanticControl` adapter handles search, folder names, destinations and assistant selection. Omni Tabs selects the source type. A hierarchical field picker cannot provide persistent file navigation with per-row commands. The installed `@rc-component/tree` handles navigation and expansion. The existing shadcn/Base UI buttons, menus and dialogs handle commands and focus. The dialog allows the Omni portal to display long destination lists without clipping. The inventory and mother sources pass the build gates.

The Docs library, legacy Sheets route, document and workbook share the navigation implementation. Tiptap owns atomic preview nodes and their history. Each node stores a type and ID. The existing Office reader renders source content with the current reader's permissions. Local session history uses an explicit, read-only list and history request. It is never added to the collaborative payload. Both browser and Agent actions go through the same page forms and document selection.

The frontend at `42f6b25` passed type checking, 42 Office tests, 16 page tests, 8 component tests, 28 prompt tests and the release build. Local Dev Suite run `20261228T134136Z-02e4d75a` round 7 passed all nine selected cases with 141 assertions, including `ats.office.docs.tree-blocks`. An isolated seeded conversation verified message text, reopening its source and omission of message text from the saved document. Separate browser contexts verified live recalculation of the preview after a source cell changed and automatic removal of the displayed data after revocation. All 94 deployed web files and the API executable matched the release checksums.

Production Chrome checks used two disposable accounts. At desktop and 390×844, checks included nested creation, rename, moving folders and files, duplicate-name rejection, disabled blank and unchanged submissions, Escape, returned focus, keyboard destination selection, removal and reload. A new workbook saved a changed cell. A document in its folder previewed that cell, another document and an empty direct conversation with the second test account. Collapse, expansion, refresh, removal and reload preserved the original sources. The viewer saw the authorized conversation and no private sheet or document content. The picker showed empty search results and handled disconnected local assistants.

An isolated daemon and the real Codex App Server used a deterministic loopback model response. The production browser received live events, inserted a session, and reopened its history after reload. The authenticated Skill created and listed a folder, read the page state, inserted a computed sheet preview and removed it by typed source and position. WorkBuddy and MyFlicker histories were not tested. Both production identities and the files and conversation created for these checks were removed.

## Composer harness selector and new chat — 2026-11-22

Inspected the installed Omni Builder page/common-components instructions. The existing Omni copy-in Radix Select remains suitable for the harness selector; it now occupies the assistant-ui composer's optional trailing action slot before Send. The same controlled provider state still drives the socket and URL. The existing Base UI/shadcn Button and Lucide PlusIcon provide the filled primary-color New chat action. No new generic control, mother source, dependency, Skill or daemon change was needed. `session-switcher-source.json` records both component selections. The single Thread consumer is CodexChat. Connection/reconnect states retain an accessible selector when the composer is absent.

Production `chat-composer-8e0a68a` was built from committed source `8e0a68a982abb57d7252ffa4340899aa53b62bed`, preserving the prior focus fix and the current server, Runner and Semantics. All 14 deployed web files matched the frontend manifest. TypeScript, component source/inventory/forbidden-control checks (90 JSX modules, 15 mother files), eight component tests, thirteen prompt tests, semantic derivation/drift checks and the frontend build passed.

Authenticated production browser acceptance exercised opening the selector, keyboard ArrowDown/Enter selection of WorkBuddy, Escape/focus return, Codex selection, and New chat resetting the native thread to an empty composer. A real WorkBuddy hello and Codex hello each received a native reply; the selector and New chat were disabled during the response. Full reload restored the Codex reply, and MyFlicker's existing four-message native history loaded after deployment. At 390×844 the open list stayed within the viewport (x=203..331, y=681..787); the selector remained inside the composer and the 32px circular New chat button used a white plus on rgb(36,88,63). Empty input disabled Send. The connecting-state fallback selector was observed during WorkBuddy switching; credential errors and daemon failure were not artificially induced. The viewport override was reset. No recruiting records were written. Receipt: `packaging/verification/chat-composer-controls-2026-11-22.json`.

## RSI iteration — 2026-11-14

Profile general tags use the existing shadcn Badge in an independently labelled Tags group. Omni Builder's common-components manual was checked: its TagsInput owns editable arrays, while Badge is display-only and already approved here. Skills retain their separate group. The profile observation includes exactly these displayed tags; there is no Agent-only projection. No picker, popup or input implementation changed. Shared accept() now preserves omitted nested object fields and replaces explicitly supplied arrays; atomic partial-resume tests protect existing work history. Production RSI Round 1 verified six fresh Chat business flows with actual saved data. At 390×844, profile QA/RSI tags and Go skills remained separate; an edited summary was saved through the human form, reloaded and restored. Independent snapshots confirmed that work history, education, skills and tags were preserved. The UI restored the summary; a separate guarded evaluator cleanup restored an untouched email from empty string to its original null. This nullable-field normalization is an open follow-up, not an exact UI-only restoration claim. Evidence is referenced in `packaging/verification/rsi-batch-a-2026-11-14.json`. No dropdown/calendar implementation changed, and unrelated picker workflows are not claimed as revalidated.

## Scope and source

Selection policy: first evaluate Omni Builder for a suitable existing component; prefer it when suitable. Otherwise choose a mature component library and document why. Omni provenance is not mandatory. Do not hand-build generic controls already provided by these libraries. The implementation described below records the current choices, not an exclusive source requirement.

All 74 JSX source modules are inventoried in `frontend/component-inventory.json`, including business pages, shared composition, UI primitives, assistant/media components and the Omni copy-in dependency closure. This is a source inventory, not a claim that every business route was tested.

Business scalar controls now dispatch through the real omni-builder `AutoInput` and `f` mother sources. Fourteen copied source modules have original SHA256 provenance and reviewed consumer fingerprints in `frontend/src/components/omni/source.json`. ATS keeps its existing API, schema/accept/provide state and routes. `SemanticControl` adapts those declarations to mother nodes; it does not maintain another field state or render a replacement text/select/radio implementation. `SchemaFields` owns recursive layout only.

The installed mother version itself used native temporal inputs. Its consumer copy has an explicit shared temporal adaptation: Calendar from the installed shadcn registry (react-day-picker), mother Select (Radix), and Popover (Base UI). The installed Builder and its development repository were not modified or silently republished. The old page-local month grid was removed. Calendar behavior/date navigation, dropdown behavior, focus and dismissal are library-owned.

## Findings and corrections

| Family | Finding | Correction |
| --- | --- | --- |
| Text, number, textarea | ATS-maintained scalar dispatch duplicated the mother renderer | Actual Omni AutoInput; host min/max/required/maxLength forwarded; nullable score and zero normalization retained |
| Date/time | Native browser pickers were passed off as semantic controls; expanded state not checked | Shared date/calendar and 24-hour hour/minute Select adapter; no native temporal inputs |
| Resume months | Separate hand-written month grid | Omni temporal dispatch with library month/year Select and Present=null |
| Tags | Array field was rendered as a textarea | Actual mother TagsInput with chips, Enter/Add/remove and schema item-length limit |
| Result/decision/status | Mixed locally composed toggle controls | Mother radio semantics; value stays the declared enum |
| Reasons | Local multi-choice implementation | Mother CheckboxGroup + TagsInput sharing the same reasons array |
| Dynamic selectors | Local field implementation, missing empty-choice disabling | Mother EnumSelect with actual API choices; empty choice sources disable the selector |
| Dialog + selector | Popup was portalled under the outer canvas and could be obscured by the dialog backdrop | Shared nested PortalRootProvider in DialogContent; popup remains inside the actual dialog |
| Lead grid editor | Library text editor bypassed business schema; replacement initially lacked autofocus | SemanticControl from leadFields; explicit editor autofocus; grid still owns Enter/Escape/commit |
| Application/stage/tasks/tabs | Business controls directly used primitive renderers | Mother navigation/Select or schema SemanticControl, retaining the existing page handlers |
| Native readonly output/button | Video invitation used raw input; utility used raw button | Approved readonly Input / Button primitives, no editable business state |
| Chat/media | Upstream assistant-ui media and conversation primitives have their own interaction/state contracts | Source reviewed and retained; not mislabeled as business semantic fields or reimplemented |

Existing shadcn display primitives (Card, Badge, Table, Skeleton, icons, separators) remain their installed implementations. They do not own editable business state. Auth/account actions, route menus, video media actions and assistant-ui controls remain their purpose-built library components; future library choices must preserve the shared business schema/state contract and document their rationale.

## Automated gates

- `npm run check:components`: scans every JSX module; rejects raw business input/select/textarea/button, native temporal controls/showPicker, handwritten listbox/dialog/tablist roles outside approved source modules, parallel month pickers, missing or modified mother files, and inventory drift.
- `npm run audit:components`: explicitly records reviewed source fingerprints and full inventory; not a substitute for interaction acceptance.
- `npm run test:components`: canonical date/time protocol, invalid times, nullable scores/zero/Present and option value/label preservation, plus time-zone/DST cases.
- `npm run typecheck`, `npm run test:pages`, `npm run derive`, `npm run check:semantics`, `npm run build`.
- Build executes component source checks, component contract tests and semantic drift checks before bundling.

## Observed local browser acceptance

Real PostgreSQL-backed API at `http://127.0.0.1:4582`, desktop and 390×844 viewport. Fixtures: Talent `16cf777a-1da8-4162-b2ad-dd9895382c49`, Application `1c96105f-1ba2-43ce-82b8-f722421de32f`, Lead `586d1c2e-0989-4a5f-a930-1c2faaacb1b6`.

| Interaction | Observed result |
| --- | --- |
| Talent text/contact fields, tags Enter, Availability selection, experience add/remove composition | Created Talent through UI and actual API |
| Resume month selector and year selector | November 2022 persisted as `2022-11`; dropdown selection returned focus |
| End month → January → Present | Persisted `null`, displayed Present after save |
| Add-to-job route selector and dialog job selector | Expanded dialog child menu visually above backdrop; keyboard option selection and Create application succeeded |
| Application stage selector and candidate tabs | Stage persisted to Interview; correct interview tab mounted |
| Date popup | Full library calendar expanded; date selected, next/previous month and Escape exercised |
| Time hour and minute | Expanded library menus; chose 10:30; end time automatically became 11:30; no native time popup |
| Narrow time popup | Expanded at 390×844 without horizontal overflow |
| Interview save/reload/edit | 2026-11-14 10:30–11:30 Asia/Shanghai persisted and reloaded |
| Missing required interviewer | Visible form validation error; no fake save |
| Feedback radio and multiline textarea | Mixed + multiline text saved through API; arrangement completed |
| Score/result | Passed and score 86 saved through API |
| Reasons | Preset checkbox and custom reason Enter updated the same selected array |
| Lead search/status | Library status choice and URL-backed query returned the synthetic QA row |
| Lead grid | Editor autofocus and keyboard Return persisted the edited Role through the cell API |

Authentication-dependent resume-evaluation submission and task completion are not claimed from the unauthenticated local instance. Production verification is recorded below after activation. Camera/microphone permissions and live media negotiation are outside this field-component change and are not claimed as newly tested here.

## Production acceptance

Signed-in Chrome against `https://recruitment.zhiyuanwangluo.online`, real production API, using temporary synthetic records. Active release: `208e0c7-compat-b6ee48581aa9`; deployed web index SHA256 `0dcfda750ca6b48421ee18ac1cba1e22cbe5128a7470bf6e0f8808005a91359f`.

| Interaction | Observed result |
| --- | --- |
| Talent create, month/year and Present | Saved through UI; profile displayed `2025-11 – Present` |
| Application route selector and dialog selector | Selected temporary job and created application |
| Calendar | Opened themed library calendar and selected November 14, 2026 |
| Hour/minute menus and keyboard | Selected 10:03; end followed to 11:03; Escape returned focus |
| Empty offices | Building/floor/room disabled with explicit configuration message; venue accepted |
| Schedule save and browser reload | Displayed November 14, 2026, 10:03–11:03, Asia/Shanghai after reload |
| Feedback | Result first; current user preselected in later Interviewer selector; Mixed + multiline feedback saved, arrangement became Completed |
| Minutes | Opened side panel; manual multiline notes saved and survived close/reopen; AI recording/transcription shows Coming soon |
| API persistence | PostgreSQL confirmed canonical epoch timestamps, completed arrangement, mixed outcome and exact notes |
| Cleanup and health | Exact synthetic application, job and talent IDs removed in one transaction; public health returned ok and anonymous talent API returned 401 |

Screenshots: `/tmp/ats-omni-calendar-production.png`, `/tmp/ats-omni-time-production.png`. Narrow width was exercised locally, not claimed as a separate production mobile run. Production resume-evaluation/task completion and camera/media negotiation are not claimed here.

Activation encountered an existing migration-14/backend compatibility mismatch during concurrent deployment. Production was recovered with the compatible active release above before signed-in write verification. The component web assets were retained. A separate attempted Linux rebuild failed at linking and was not deployed; local server tests and clippy passed. `server/build.rs` now tracks the migrations directory so new migrations invalidate cached embedded migrations.

Final checks: 74-module component audit and 14-source fingerprints passed; TypeScript passed; 5 component/time tests and 8 page-contract tests passed; semantics drift check, frontend build, 8 server tests and clippy passed. Source audit coverage is exhaustive for the inventoried JSX modules; browser evidence is the explicit interaction matrix above, not every route/action.

## Settings follow-up

Added the previously missing `/settings` page and main-navigation entry, with a declared page schema and shared `SchemaForm`/Omni scalar controls. Building and floor collections reuse the existing recursive form composition; rooms reuse TagsInput. No new generic control implementation was introduced. The inventory now contains 75 JSX modules.

The hierarchy is stored in PostgreSQL `workspace_settings` by migration 0015. Existing JSON configuration is imported only on first initialization. The same GET `/api/config/offices` feeds Settings and interview scheduling; PUT validates the hierarchy and compares the expected snapshot to avoid overwriting concurrent edits. Configuration changes do not rewrite historical arrangements.

Local real-API/browser observations: added building/address/floor/Room A, saved, refreshed and restarted the API with values retained; selected the configured building in an interview draft and observed address fill, floor options and room options. Real API rejected blank names, duplicate buildings and stale edits; original API-test configuration was restored. Page-contract regression covers incremental blank drafts and clearing all buildings. Production acceptance is recorded in the Settings release receipt.

Production Settings acceptance passed: signed-in hierarchy create/save/reload; SQL confirmation; interview draft building/address/floor/room cascade. Temporary configuration was restored to the original empty array. No interview was submitted. Release `settings-31acff64`; 40 semantic assets validated. Narrow width was not separately exercised for this new page. Exact receipt: `packaging/verification/office-settings-2026-11-13.json`.

## Talent career source and canvas focus — 2026-11-13

Removed editable Talent `headline`, `company` and `experienceYears` from new/edit forms and their Agent contracts, and removed the separate year counter from Lead conversion. Retained the existing Omni scalar/month/availability controls and source manifest; no new control, dependency or parallel state was introduced. Summary fields remain declared read outputs. Migration 0016 makes the database work-history projection authoritative for all writers and backfills existing profiles; a lead with only role/company facts is converted to an undated experience instead of losing those facts.

The large green rectangle was the global focus outline applied to the main scroll container. Shared stylesheet overrides now suppress canvas/panel outlines while retaining the controls' keyboard focus rings. This is a focus-style change, not a change to chat transport, history or input behavior.

| Exact interaction | Observed result |
| --- | --- |
| Local `/talent/new`, existing Omni month/year and Present controls | Entered one 2020-01–Present experience; created through real API; profile showed matching role/company and 6 completed years |
| Local `/talent/:id/edit`, 390×844 | Opened month menu, selected February with ArrowDown/Enter, edited company, saved and refreshed; `2020-02` and updated company persisted |
| Local End month menu | Escape closed it and returned focus to its trigger |
| Local clearing history | Remove experience → save → refresh cleared role/company and returned 0 years |
| Local Lead conversion | Form had no year counter; conversion retained legacy role/company as one undated experience |
| Production `/talent/new` and `/talent/:id/edit` | Signed-in create succeeded; changed current role and added overlapping 2022-01–2025-01 past experience at 390×844; save/reload retained current role/company and 6 years |
| Production expanded month/year and Present | Narrow dropdown remained within viewport; end year selected; Escape returned focus; no horizontal overflow |
| Production saving and validation | Pending state disabled fields; empty required Name blocked submission; duplicate phone displayed the real API conflict message |
| Production Lead create/convert | Converted without a manual year value; profile and PostgreSQL retained role/company in an undated experience |
| Production `/talent`, `/jobs`, `/applications`, `/leads`, `/tasks`, `/settings` | Activated Skip to content on each; actual focused `main-content` had `outline-style:none`. These are focus checks, not complete workflow acceptance for unrelated modules |
| Production keyboard focus | Tab moved from Name to Phone; input focus ring remained, while focusing main did not draw a canvas rectangle |
| Live Agent catalog via installed Skill | New/edit params omit all three derived fields; detail returns still expose them. The native function execution check could not complete local-agent authorization and is not claimed as passed |

Checks passed: source/inventory gate (75 JSX modules, 14 mother files), typecheck, 9 page-contract tests, 5 component/time tests, semantic derivation/drift check, production web build, Rust format/clippy, 8 server tests and PostgreSQL career assertions. Assertions cover ranking independently of array order, concurrent roles, gaps, overlaps, invalid/unknown/year-only/future dates, empty history and trigger enforcement against conflicting summaries.

Application release `career-bab1503c` passed production preflight, migration and readiness checks. A concurrent frontend deployment subsequently activated `bootstrap-trace-career-20261113` while preserving the exact career backend binary SHA256 `4eeaccfabde458fdd63734122f47abcf6ff932d2fc6297dcf604ec9a612110b7`. The browser observations above were completed against that active release. Semantics release `career-bab1503c` validated 40 assets, catalog revision `7a70c4a8007e37ae23d5accbbdd8645f131b9469f735795a15110c9653614ef7`. Exact synthetic IDs and cleanup results are in `packaging/verification/talent-career-2026-11-13.json`. Screenshot: `/tmp/ats-career-production-new.png`.

## Profile actions and Application status labels — 2026-11-13

Moved the profile edit link into the Resume tab's content and named it **Edit**. Other tabs do not render this link. The reusable Resume display remains unchanged for Lead and evaluation-task consumers. Candidate profiles opened directly and through the Application route aliases share this placement.

Component selection: the existing Omni navigation Select already supports rich option children, so its options now compose the established `Status` / shadcn Badge with each job title. Radix still owns option selection, type-ahead, keyboard and dismissal. The selected Application's stage continues through `SemanticControl` → mother `AutoInput` / `EnumSelect`, using the same form draft, accept/provide and concurrency-checked API action. Header-scoped stylesheet rules give its trigger a pill appearance. It is required because the stage enum has no empty value. No new generic control or mother-source patch was introduced; the source manifest remains unchanged. The component inventory was reviewed and recorded.

| Exact interaction | Observed result |
| --- | --- |
| Local Application selector, desktop | Opened both job choices with their status badges; ArrowUp + Enter selected the other Application |
| Local stage save/reload | Applied → Interview persisted through the real API and appeared in the job-menu badge after reload |
| Local Escape and focus | Both Application and Application stage menus dismissed; Application focus return observed directly |
| Local 390×844 | Opened both menus; job names and status tags fit the viewport; Interview tab had no profile Edit link |
| Local Edit and Talent-only context | Resume's Edit opened the actual editor; selecting Talent profile hid the stage control and retained Resume Edit |
| Local loading/disabled | Stage control disabled while the newly selected Application loaded |
| Local concurrency error | Another writer moved Interview → Offer; stale Hired change displayed the real 409 message; reload showed Offer |
| Production existing candidate | Resume contains Edit; Interview has no top-level Edit Talent; expanded job menu showed Applied / Interview / Screening tags alongside the matching job titles |
| Production temporary Application | Applied → Screening saved through the stage control; a fresh page load displayed Screening; PostgreSQL confirmed Screening while the other Application remained Interview |
| Production screenshot | `/tmp/ats-profile-controls-production.png` shows the expanded real job selector, per-job status tags, selected status pill and Resume Edit |

Automated checks: TypeScript, source/inventory gate (76 JSX modules, 15 mother files), 6 page-contract tests, 5 component/time tests, semantic drift/audit (15 pages, 6 tabs, 13 action forms / 21 metadata files), and production build passed. No business schema or backend change was required. Browser evidence is limited to the exact interactions above; production narrow-width and native Agent execution are not separately claimed.

Initial release `profile-controls-2415f782` reused the active backend and passed preflight, activation, health and authentication checks. A concurrent compatibility release then activated `catalog-compatible-20261113`; final production browser verification used that release and confirmed these UI changes were retained. The backend hash stayed `e46aae706f0dbc1034949be5a7094de627144dae391bcbd10599feece91dede6`. Exact release hashes, synthetic IDs and cleanup are recorded in `packaging/verification/profile-controls-2026-11-13.json`.

Cleanup removed this acceptance run's two Applications, candidate and unreferenced Job in production, and all five local fixture records. The other temporary Job was reused by a separate `QA Skill Acceptance 1113-B` flow; that Job and the separate flow's Application were preserved. The first cleanup transaction rolled back safely on this foreign key before the scoped cleanup was corrected. Final health was ok and anonymous Talent access remained 401.

## Interview tasks and minutes drawer follow-up

Release `interview-54dff7fb` adds real interview tasks alongside resume evaluations (All tasks / Resume evaluation / Interview). The task query derives from actual arrangements, assigned user IDs and feedback, excludes cancellations and supports unique legacy user-name matches. Newly saved arrangements retain the registered interviewer ID; no fixture users were inserted.

Minutes now reuse the actual Omni library Drawer (Radix Dialog) in nonmodal mode, mounted independently of activity tabs. Opening defaults to Resume; switching candidate tabs preserves draft state. Desktop content makes room; drawer and Chat align at top 0 and share exact adjoining edges. Activity toolbar/list/item spacing is explicit. Inventory: 76 JSX modules and 15 source modules. Local browser verified desktop, 390×844, draft preservation, background interaction, close/focus and Chat adjacency.

Production browser confirmed the user's original 16:42 Amara Okafor interview in Pending My Tasks, then created a temporary business fixture with the actual signed-in user, observed its task, opened resume/notes from that task, switched tabs and saved multiline notes. SQL confirmed exact persisted notes and registered user ID. Browser connectivity interrupted before the full feedback/cancellation cycle; that cycle is not claimed. Exact fixture IDs were cleaned transactionally; the original arrangement remains scheduled. No chat connection/message behavior was changed. Full receipt: `packaging/verification/interview-tasks-drawer-2026-11-13.json`.


## Semantics metadata explorer and existing auth — 2026-11-13

The independent `semantics/web` frontend has its own source manifest and build inventory. It imports no ATS frontend code. Inspected the installed Omni page/common-components instructions and actual navigation/UI source before selecting controls: copied unmodified `Button`, `Input`, `Tabs` and `Accordion`, with four original SHA256 fingerprints in `semantics/web/component-sources.json`. Their consumers are the standalone App and schema Preview only. The inspected Omni library has no selectable keyboard file tree; the maintained [Ant Design ecosystem Tree](https://github.com/react-component/tree) owns tree selection, expansion and keyboard behavior. The host only supplies resource paths and theme. The sign-in action is a navigation link into existing application auth.

Production release `auth-9c258e0f76ea` preserves the exact current 41-file catalog (`27a044bed33df39c742a7956a7886443973ce5266f8dffa394f2aecd9eaa0d15`) and the existing ATS frontend from `interview-54dff7fb`. Browser and Agent use the same auth users, allowlist, signing keys, PKCE code/grant store, refresh rotation and introspection; no separate account registry or manual token entry exists.

| Exact production interaction | Observed result |
| --- | --- |
| Sign in from selected Talent file in Chrome | Reused existing application auth session, returned directly to the selected file |
| Sign out, then Sign in from selected table/source tab | Browser session cleared; existing auth returned to the same file and source mode |
| Resource tree folders and keyboard | Click expanded folders; Home/Left collapsed root; Right/Down selected focus; Left/Right collapsed/expanded API folder |
| Page / Function / Table selection | Rendered Talent Pool views and schemas, Create Talent input/output and invocation, and Talent table's 12 columns |
| Omni Tabs and Accordion | Arrow keys switched Preview/YAML; Enter expanded/collapsed nested schema; raw YAML rendered unchanged |
| Search empty/clear/focus | No-match message; Escape cleared and retained input focus; Clear search restored tree |
| Busy and error states | Refresh was disabled during real API loading; missing file showed real 404 message and Back restored the selected file |
| URL and reload | File and source mode retained after reload; Back restored selection after the missing-file check |
| 390×844 | Tree above preview; selected table, opened source and signed in/out; document width stayed 390px |
| Current installed Agent | Existing auth read all 41 resources after deployment |

Checked the original YAML API and browser reads under the same resource grants. This is a read-only explorer, so business save/persistence controls do not apply. No live account/grant revocation was forced; actual long session expiry and timed refresh are not claimed as exercised. The zero-grant catalog is covered by backend tests, while the browser empty state exercised was search with no matches. Native temporal inputs, handwritten popups and second Agent-only field/selection state were not introduced.

Checks: 9 ATS and 14 Semantics tests, workspace format/clippy, standalone TypeScript/build, two resource-tree tests, component fingerprints/inventory and deployment shell syntax passed. Both service activations passed production readiness/authentication; HTTP checks rejected unauthenticated reads, unbound callbacks, obsolete token entry and cross-origin sign-out. Exact receipt: `semantics/verification/2026-11-13-browser.json`.


## Job people and Lead ownership — 2026-11-13

Inspected the installed omni-builder page/common-components instructions and the copied AutoInput, EnumSelect, Checkbox and CheckboxGroup source. Job access roles and default rosters use the actual Omni CheckboxGroup and canonical account-ID arrays; single-account fields use its existing Radix-backed EnumSelect. Save to job uses the actual Omni boolean Checkbox. These finite registered-account rosters need neither free-text tags nor a new popup implementation. The host's pure schema adapter now maps checkbox-group and checkbox widgets to their mother constructors. Mother component source is unchanged; source fingerprints and the full 76-module inventory passed the build gates.

Consumers reviewed: Job create/edit/detail, Lead create/edit/detail/grid, new and existing evaluation assignment forms, interview arrangement and feedback forms. Only LeadGrid requests SemanticControl autoFocus; the shared adapter now focuses the real control by its generated ID. Selecting an owner commits that single grid cell through react-data-grid's existing commit API. Other fields retain their existing draft/commit behavior.

Exact exercised interactions:

- Local Job create: selected collaborator, hiring manager, resume evaluator and interviewer; Owner dropdown Escape returned focus; saved and reloaded the real Job and team. Production Job create saved owner/collaborator/hiring manager and empty defaults, then actual evaluation/interview actions appended their account IDs.
- Evaluation assignment: local preset evaluator was checked automatically; clearing all selections showed the actual required-field error; Space toggled a checkbox; multiple accounts and Save to job saved two tasks and appended the new default. Reload/reopen showed both accounts checked. Production Send saved a task and default; reopen showed the account checked while Save to job reset to false. Initial loading and real submissions disabled the affected controls.
- Interview arrangement: local 390×844 dropdown put Job accounts first, preselected a Job account, accepted another selection and returned focus to Interviewer on Escape. Opened the real calendar and chose November 14, opened the time dropdown and chose hour 10, then saved a remote arrangement and reloaded its actual time/account. The local feedback consumer selected an account ID and saved completed feedback. Production keyboard Enter selected the interviewer; Escape returned focus to the trigger; checked Save to job persisted the roster and reopening preselected “Job · Zhiyuan Yu”. Reload retained the actual scheduled arrangement. Local 390px document had no horizontal overflow.
- Lead create/edit: local selected Manager, saved/reloaded, changed to Owner and saved. Lead grid keyboard End/Left reached Owner at 390px; selected Manager and reloaded its detail with that owner. Production grid Enter opened the owner dropdown, Escape returned focus to the trigger, Clear saved null, and selecting the existing account committed immediately. A real Agent API read confirmed both the empty and restored owner; browser reload showed the restored name.
- Native Agent catalog and controlled SQL read the deployed contracts and the exact persisted Job roles/default arrays and Lead owner. Page actions continue to use the same schema, in-memory draft and options as manual controls. No separate Agent-only field state was added.

The isolated HTTP regression used six fixture accounts in ats_job_people_check only: 90 checks cover each visibility role, default-only exclusion, direct/nested/encoded-ID requests, SQL/CTE visibility, hidden-table alias rejection, atomic multi-account assignments, duplicate retry, withdrawal and Lead owner writes. It inserts no production accounts. Server tests (10), page contract tests (6), component/time tests (5), typecheck, workspace format/clippy, semantic derivation and build gates passed. Production multi-account isolation is not claimed: the real workspace currently has one approved account, and its role matrix was verified in the isolated real API instead.

Production Job edit also saved and retained all five people fields. Full receipt: `packaging/verification/job-people-2026-11-13.json`.

Production existing evaluation reassignment and interview arrangement editing saved through their normal forms; the original task/arrangement identifiers and registered accounts remained unchanged. Exact temporary records and their linked tasks/activities were removed transactionally after verification.


## 2026-11-16 — independent recruiting domain storage

No frontend component or page source changed for this work. Recruitment and Semantics browser files were copied byte-for-byte from their active production releases; deployment acceptance verifies their hashes. Component provenance/forbidden-control checks passed for 76 JSX modules and 15 mother source files.

Agent Dev Suite Run `20261116T072501Z-8d2255a7` passed all 12 cases and 158 functional assertions. Five GUI cases create/edit/save/reload the existing evaluation, assessment, arrangement, feedback and Offer forms at 1360px and 390px. The arrangement case opens/selects the date and time controls, saves its registered interviewer and persists interview minutes. API cases verify authorship, validation, concurrent task/feedback completion, domain foreign keys, access and revocation. Fixtures are case-owned and cleaned. Cases were reviewed and promoted to active.

Production `domain-split-e548aac` was verified through the signed-in browser and installed Skill: all five typed domain assets were queried; an interview arrangement/feedback JOIN succeeded; Offer editing survived reload; minutes persisted; remote interview room creation and authenticated room loading succeeded. Media devices/transport were not exercised. Old activity data was intentionally cleared, with no historical data conversion. Production QA records and the room were removed; the original 48 Talents, 16 Jobs and 17 Applications remain. See `regression_test/acceptance/production-recruiting-domains-2026-11-16.json`.

## Searchable hiring-team people and field-scoped Save to job (2026-11-16)

Selection: inspected the installed omni-builder page/common-components instructions and the actual PersonSelect, SelectShell, f.person and reference-lookup source. Omni already provides searchable person chips, single/multiple selection, keyboard navigation, Escape/focus return and identity hydration, so no substitute picker or new selection implementation is introduced. ATS adds only the authenticated registered-user source and converts display references to the existing schema's account IDs. Job presets remain initial selected IDs; they do not restrict the searchable directory. The same controlled form values are accepted/provided to Agents and submitted to the API.

Shared consumers reviewed: evaluation assignment/reassignment; job Owner, Collaborators, Hiring manager, Resume evaluators and Interviewers; lead Owner including grid edits. Interview scheduling/feedback retains its existing scalar selector, but its Save to job now attaches to the Interviewer field. All checkbox fields use an inline checkbox/label composition. `ui.attachTo` controls layout only; the separate boolean remains in the same schema/form state and only requests persistence of the associated people IDs. No notes or whole-form payload is persisted to job defaults.

Source manifest retains upstream hashes and records English person/error labels plus the ATS people-source adapter. Inventory/source checks remain build gates. Interaction results and any untested scope are recorded in the release verification receipt after real-API execution.


## Application pipeline — 2026-11-16

Evaluated the installed omni-builder page/common-components instructions and actual copied sources. Reused Omni Tabs for the stage counts, SemanticControl/AutoInput Select for stages, and the existing CheckboxGroup plus TagsInput for one archiveReasons array. Job summaries use navigation links; Card/Table/Badge and Dialog reuse installed shadcn/Base UI primitives. CandidateCells is shared display composition extracted from TalentList, not a replacement field. No generic picker, dialog or tabs implementation was added.

Dev Suite Run 20261116T110051Z-06193213: the final GUI repair round 20261116T110720Z-4f160a30 passed 26 assertions against the isolated real API at 1440×1000 and 390×844. Exercised Job count→Application job/stage navigation, All Active including Hired, zero-count stage, job selection including empty jobs, archived reasons, shared Talent work/education, search-independent counts, Arrow/Home/End, expanded stage menu and Escape/focus, stage save/reload, archive dialog and Escape/focus, empty reasons/server error, Space preset selection, custom Enter input, archive save/reload, disabled archived stage selector, and Restore. Narrow flow expanded both stage menu and archive dialog and saved/reloaded/restored. Integration round 20261116T110615Z-0e89e9cf passed archive/restore concurrency, normalization, no-op retries, history, permissions and Agent SQL status/reasons. Migration assertions preserve prior stages/reasons and Hired active status. Production acceptance is recorded separately after activation.


Application layout correction: removed the repeated title and descriptive sentence, uses the full workspace width with 16px side padding, and keeps a 190px job column with one-line ellipsis. Evaluated Omni's common-components/navigation sources; no suitable tooltip wrapper is supplied there, so full job names use the already installed shadcn/Base UI Tooltip. Final GUI round 20261116T111702Z-3347ff16 passed 31 assertions, including real hover/full text, one-line overflow, job-list clicks, no centered gutter, and the desktop/narrow archive/stage flows above. Source builds from a clean release snapshot; unrelated concurrent UI changes stay outside this release.


Production acceptance: published source 7307bc5eed8e3748a1ee97fa62a2017ad6756a0f with database backup and fresh-database preflight; migration 25 and the 71-asset Semantics snapshot activated successfully. Chrome used normal public HTTPS and the existing sign-in. Desktop verified Job counts→scoped Application, All Active/Hired, archived list/reasons, compact job navigation/full-name tooltip, stage save, archive preset+custom save and reload. At 390×844, stage menu and archive dialog expanded, archive save/reload and Restore succeeded. Agent SQL matched the persisted status/stage/reason array. The temporary session was revoked and all four task-owned applications plus their jobs/talents were removed. Default viewport was restored. A concurrent people-picker release then retained this workflow; final Applications reload was checked there. Evidence: packaging/verification/application-pipeline-2026-11-16.json.


## Application list density and pipeline scopes — 2026-11-16

Application rows omit candidate tag chips and render their stage/status inline with the job title. Talent's shared CandidateCells keeps its existing tags by default; Application opts out through the display prop. Removed hidden tags from the Application page observation. The existing Omni Tabs and Job navigation links are retained. All Active and Archived have a muted area plus a 2px divider and 8px separation from the five recruiting stages. These are presentation rules, not a new tab or separator control. Acceptance is recorded after browser checks.

Production acceptance: release aa56b9d40918a242070596a1b0d69293f3a661db activated with the current server binary retained byte-for-byte and a 71-asset Semantics snapshot. Signed-in Chrome displayed 17 application rows with zero candidate tag groups and zero badge chips. Scope dividers computed as 2px with 8px gaps in both Application Tabs and Job navigation. Desktop/390×844, Archived empty state, Home to All Active, job filtering and Job Assessment count→Application filter were exercised against the real API. Talent's shared consumer retained its original tag group locally. No production recruiting records were written. Local owned fixtures were removed and viewport restored. Build passed component source/forbidden-control gates, typecheck, nine page contract tests, semantic derivation/audit and the production bundle.

## 2026-11-16 — ATS semantic asset directory and SQL data preview

Selection: reused the verified Omni `Tabs` and the shared `PageFilters` →
`SemanticControl` → `AutoInput` path. Inspected Omni `AutoTable` source before
choosing the already installed MIT `react-data-grid` 7.0.0-beta.64 for positional
SQL results: this preview needs column virtualization, resizing and spreadsheet
keyboard navigation that AutoTable does not provide. Schema and contract views
compose installed shadcn Table primitives. No new picker, popup, form field or
parallel Agent state was introduced. Copy-in mother source hashes are unchanged.

Local browser acceptance against the real ATS and independent Semantics APIs:

- Opened Semantics through workspace navigation; expanded the type selector and
  selected Tables. Search matched a newly registered personal asset; a no-match
  search showed its explicit empty state.
- Opened Schema and Data, resized a numeric column, moved between grid cells with
  arrow keys, and changed tabs with arrow keys. Large Int64, exact numeric, JSON
  and NULL values matched the real query response.
- Opened the selector at desktop and 390 × 844; Escape closed it and returned
  focus to the trigger. The narrow layout stacked directory and detail; the data
  grid scrolled horizontally to later columns.
- Empty real table retained all column headings and displayed zero preview rows.
  Removed only a disposable empty table's physical storage to exercise the real
  SQL failure. The page showed an error, then Retry recovered after restoration.
  Reload retained selected asset/panel and reloaded the actual data.
- An API asset rendered readable input/return fields and disabled the Data tab.
  Read-only previews have no save control; create/append persistence and owner
  access were verified through the real APIs in the scoped regression.
- Source declaration and shared observation validation retain exact preview
  values in the Agent-visible return fields. No date/time controls were changed.

Scoped API evidence: Run `20261116T125925Z-e3728d6d`, latest round
`20261116T131454Z-95d98510`, three cases / 94 assertions passed, covering existing
SQL behavior, runtime registration, issuer/subject ownership, cross-account
read/write denial, source joins, forced row security, restart persistence,
pending-registration recovery and native credential/session boundaries.
Production acceptance is recorded separately after deployment.


## 2026-11-16 — Preserve semantic asset directories

Replaced the flat ATS asset list with the same established `@rc-component/tree`
1.5.3 used by the independent Semantics browser. Omni common-components and the
actual navigation mother source have no suitable selectable resource tree.
`features/semantics/component-sources.json` records library and copied path-tree
utility provenance. The library owns keyboard/disclosure behavior; derived ARIA
levels describe the hierarchy in its flattened DOM. The actual expanded folders
are included in the existing page observation.

Local real-API browser checks exercised folder click collapse/expand, keyboard
Right/Left expansion, distinct `jobs/detail/` and `jobs/detail.yaml`, page contract
selection, filtered personal paths retaining all parent folders, table Data with
exact numeric/NULL values, and reload revealing the selected personal leaf.
No form or date/time control changed. Narrow-screen and production checks follow
the immutable release.

Production acceptance: `asset-tree-d5a04f6`, code
`d5a04f6bb1a4478d584f23a32d7fbdb7a59be234`. Signed-in Chrome against the
real APIs displayed the authored directory hierarchy. Right/Left collapsed and
expanded Tables; keyboard Enter selected Jobs. Schema and Data loaded 16 visible
rows and retained selection/panel after reload. Search `add_candidate` retained
all five path levels; clearing it restored the catalog. At 390 × 844 the page
width and scroll width were both 390; the 276px grid contained its own 3000px
horizontal scroll area. Desktop screenshot confirmed folders and same-stem files
remain distinct. No console errors; viewport restored.

The preceding runtime-asset production release was also accepted through the
installed native client: create, live metadata, exact Int64/Decimal DataFrame,
owner listing, append, SQL reader role and clean CLI output (nine checks). The
synthetic production table was removed after verifying forced RLS and zero rows
for another actor. Both local browser fixture tables were removed. Full receipt:
`packaging/verification/semantic-assets-2026-11-16.json`.


## 2026-11-16 — Opaque semantic preview headers

Reproduced the reported Applications preview in production: after vertical
scrolling (116px) and horizontal scrolling, sticky column headers computed a
transparent background, allowing row text to show through. The explorer theme
referenced nonexistent `--muted`/`--border` variables; switched the feature to the
existing `--color-*` tokens. Restored its cell separators through the CSS reset,
matching the existing Leads grid adapter. The installed grid and its native
sticky/scroll/keyboard behavior are retained; no new control or parallel state.

Local real-API acceptance used a disposable 64-row / eight-column personal table.
Ctrl+End scrolled 1714px vertically and 681px horizontally. Headers remained 48px
high with an opaque rgb(242,244,239) background and 1px cell separators. Verified
the empty state after clearing only that fixture. At 390px the grid contained
its own horizontal overflow, with no page overflow. Removed the fixture and its
metadata afterward. Typecheck and build passed, including eight component tests,
component-source/forbidden-control gates and semantic drift checks.

Production acceptance: release `preview-header-005c669`, frontend code
`005c669610b5d2cea1147ec79d03e3b6b076354e`; server bytes retained from the
previous production release with separate provenance. Rechecked the exact
Applications table at desktop and 390 × 844: Ctrl+End exercised both axes
(116px vertical; 681px desktop / 1326px narrow horizontal). The opaque header
covered passing row text. Header and first-row edges matched after reload;
separators remained visible. No console errors; viewport restored.
Receipt: `packaging/verification/preview-header-2026-11-16.json`.

## Portable MF Talent page — 2026-11-16

The starter reuses the ATS shadcn/Base UI Input and Button adapters with source and copy hashes in builder/page/templates/talent/component-sources.json. Omni semantic fields were inspected; the existing ATS adapters preserve the shared page contract without a second field implementation. The portable wrapper adds no business picker. Agent Dev Suite Run 20261116T144527Z-2397f932, round 20261116T151224Z-181ccc9e exercised real Talent API filtering, visible/Agent state equality, clear/empty/error/disabled states, keyboard input and Escape, reload, desktop/narrow views, standalone daemon selection and the actual ATS chat/App Server connection. No date/time/select/dialog controls changed. No business save operation exists on this read-only page. Production acceptance is recorded separately in packaging/verification/mf-pages-2026-11-16.json.

Production MF acceptance completed on 2026-11-17: user-owned build `96bab66e-0716-47b1-98ca-138a6c1c67ce`, published through the installed Skill and authenticated daemon. Native browser verification confirmed real Talent API results, standalone CLI changes on the visible control, the ATS natural-language invocation, retained conversation hash, reload with chat history and an independent shared URL in a new tab. Local repair round `20261116T155038Z-31424418` passed 19 GUI and 12 protocol assertions. Production automation could not attach through CDP; its failed attachment is retained and is not a passing browser test.

## Custom pages directory — 2026-11-17

Added an owner-scoped navigation folder, stable page entries, and a directory with Refresh. Inspected Omni common-components: Tabs/Accordion do not supply an application routing directory, so this composition reuses existing React Router Link navigation and the installed shadcn/Base UI Button. No generic input, picker, tree widget or parallel Agent state was introduced. Inventory gates were refreshed. Run `20261116T161017Z-83b5b71b` passed 13 assertions against the real isolated API: separate owner/unrelated catalogs, version de-duplication, keyboard entry, selection/breadcrumb, preserved hash, refresh/reload, injected empty/error recovery and 390px layout. Production `custom-pages-c612cc9` was verified through the signed-in browser: directory -> talent-explorer -> real Talent API data, with the owning folder and page highlighted. No business writes or new shared control implementation.

## Formal Builder and runner — 2026-11-17

Kept the existing ATS shadcn/Base UI Input/Button copies and provenance; no generic control implementation changed. The starter now uses the shared typed SDK and page title from the compiled schema. Real-API Run `20261116T171705Z-17d2966d` passed 22 GUI, 10 namespace/compilation and 12 upload assertions, including keyboard/Escape, clear/disabled/empty/error, narrow width, reload, actual standalone/ATS daemon connections and Builder readback of the loaded build. Production: the installed consumer built and published the user project outside `.trial`; Builder verified all 14 compiled files and the live independent page. Native browser verified the visible control/result, and an actual ATS Chat turn applied Amara and observed one match with the thread preserved. No business records were changed. Receipt: `packaging/verification/mf-formal-2026-11-17.json`.


## Personal table imports and namespaces — 2026-11-17

Selection: inspected Omni FileField/UploadCell. They persist attachments through
an upload Function; this workflow reads local tabular bytes for review before
writing typed rows. Reused installed shadcn Input for file selection, Table for
source/mapping previews, and existing SemanticControl → Omni AutoInput for table
name, description, worksheet, column names and SQL types. Existing controls own
keyboard/overlay behavior. The import page uses the normal usePageForm
accept/provide/actions, including cancellation; source and library declarations
are in features/semantics/component-sources.json.

Local browser checks: empty My tables directory, explicit physical/semantic
locations, prompt copy, real CSV and XLSX file selection through the system
picker, worksheet selection, column rename/type changes, keyboard selection and
Escape/focus return, invalid-width rejection/disabled submit, actual API saves,
exact numeric/identifier/NULL readback and reload. Final CSV import used the new
begin/batch/complete protocol and its canonical definition showed the dedicated
user schema and file provenance. At 390px, page scroll width equaled the viewport.
Browser extension file injection was unavailable; the native chooser was used
without changing extension permissions.

Production acceptance: `user-data-71385b9` / signed Superpower bundle `0.2.29`.
The signed-in browser displayed the dedicated physical schema and the personal
directory even with zero tables. Copied the Agent prompt, selected the Metrics
worksheet from a real XLSX using the system chooser and keyboard, edited the
table name/description, opened the SQL-type menu and checked Escape/focus return,
then saved through the import APIs. Data preview and reload retained both rows,
the leading-zero code and exact decimal. Definition showed the personal schema,
user-chosen table name and file provenance. At 390px both import and preview
pages had document width 390px. Empty submission was disabled; console errors
were absent; viewport was restored. Cancellation and invalid-file states were
verified locally, not claimed as production browser interactions. The published,
separately installed consumer scaffold imported and retried 10,001 rows through
the actual daemon, with SQL confirming no duplicates. Both production fixtures
and their semantic definitions were removed after verification; the user's
schema and existing custom page were preserved. Receipt:
`packaging/verification/user-table-imports-2026-11-17.json`.


## Structured asset prompts — 2026-11-17

Inspected Omni common-components and actual FileField/UploadCell mothers. Scalar fields are not an inline document editor; FileField persists attachments and cannot return the selected native source path. Added Tiptap 3.34.0 / ProseMirror for text editing, atomic React placeholder nodes, selection, deletion, undo and clipboard, reusing installed shadcn Input/Button. This is a chat integration, not an Omni copy. Source/library decisions are in components/assistant-ui/structured-prompt-source.json. assistant-ui Thread has one ComposerInput integration point; ordinary messages and asset templates use that same editor. Only the document's actual values are projected into the existing composer/send protocol. No browser draft/history/path storage was added.

The asset Add menu reuses the installed shadcn/Base UI Menu; AccountMenu is its other existing consumer. Search/type filters retain the existing Omni-backed PageFilters, now entirely inside the tree column. Personal directories are sorted before public directories before assigning ARIA positions. GUI file import and its generated page asset were retired; backend import APIs remain for Agents.

Local real-API/browser acceptance: removed page heading/My tables/storage copy/Refresh assets/GUI upload, personal-root ordering, empty root, search no-match and clear, type popup and Escape/focus, Add menu and Escape/focus, Page/Table/Wiki insertion, typed input edits, removable inline placeholder, source file selection and absolute-path capsule, folder Cancel preserving draft, table-scoped Update data insertion, and 390px document without horizontal overflow. Actual Codex App Server connection sent the filled structured prompt, streamed tool events, read the synthetic CSV with Python and returned two rows / first ID 00123. The submitted message contained actual fields/path and no UI hints. No asset was written.

Native helper uses rfd's system file/folder dialogs in a signed app bundle on a main thread. Explicit AppKit activation/finishLaunching is required for non-windowed helpers; an initial failure was fixed and rechecked. Only selected paths return on the origin-checked chat socket. Native file selection and folder Cancel were exercised; native Escape cancellation is not claimed.


Production acceptance completed: ATS frontend `asset-prompts-1e17703`, semantic asset snapshot `asset-prompts-38f5d2c`, signed bundle `0.2.32` (Skill `0.2.31`, runtime `0.2.16`). Reused the unchanged production server/semantics binaries with separate provenance, DB backups and fresh-database preflight. The signed-in browser verified removals, tree-scoped filters, personal-first ordering, all three Add templates, exact nested Builder module paths, scoped Update data, real table preview, native file and directory selection with absolute-path capsules and focus return, history draft retention, and Add returning from History. Final frontend polish focused the first new Table field; verified after production reload. No production business data or chat messages were submitted. Wiki remains explicitly draft-only.

An installed-consumer failure revealed that the daemon symlink did not expose the adjacent native picker app. The installer now links and repairs it, and isolated release acceptance checks the installed app's existence and strict signature. Final native production file/folder selection passed. The packaging suite passed 48 tests after deterministic gzip fixtures; filtered Agent Dev Suite Run `20261116T235415Z-1eae65a7` passed four cases / 80 assertions. Production desktop and local 390px coverage are recorded separately; no production narrow, native Escape cancellation or full production Agent turn is claimed. Receipt: `packaging/verification/structured-asset-prompts-2026-11-17.json`.

## Builder dependency and SQL visualization — 2026-11-17

Builder now owns one standard source tree under `skill/recruitment-superpower/builder/page/components/`, with build/check tooling under its sibling `tooling/`. Templates hold only business examples. The generated page uses a pinned portable npm archive, containing canonical contract sources from `page-runtime/contracts`, existing semantic controls/query lifecycle and the real Omni visualization declaration/compiler/renderer. No component source is moved into the Runner. The dependency provenance manifest and source gates audit both its JSX consumers and the business page; generated per-project inventories live in `.recruitment/component-inventory.json`. Frontend control implementations were not changed by this extraction.

The existing semantic-page browser case passed all 18 assertions against the isolated real API. Visualization passed 17 assertions in Run `20261117T051030Z-ffa92c15`, repaired round `20261117T051520Z-6ac2d79c`: real SQL, owned application counts, both preset/status selects, mouse and keyboard selection, Escape/focus return, empty rows, Agent changes, invalid atomic patches, actual SQL failure, network failure/retry, stale-chart removal, 390px layout, reload, ATS embedding and fixture cleanup. The initial JSON key-order mismatch and its failure evidence are retained. Existing seven semantic/query contract tests and five visualization/SQL contract tests cover their corresponding pure boundaries. Packaging tests cover portable distribution and update-failure retention; production release/installed-consumer evidence is recorded separately after delivery.

Production delivery completed with Skill 0.2.33 / signed bundle 0.2.34, native 0.2.16 unchanged. The npx-installed Builder produced the identical component archive, rebuilt/published the trial report and verified all fourteen deployed files plus the explicit actual browser build. Signed-in production Chrome verified manual/Agent filters, actual SQL data, empty/error/recovery, URL reload and ATS embedding. A 520px expanded preset menu remained inside the viewport; DOM Escape returned focus. Automatic production CDP attachment timed out; that failed round is retained and is not represented as a passing automated run. Production physical keyboard and 390px are not claimed. Exact evidence: `packaging/verification/page-builder-viz-2026-11-17.json`.

## Department tree — 2026-11-18

Evaluated installed Omni Builder's page/common-components/schema documentation and actual `f.tree`, TreeSelect and SelectShell source. The existing mother component supports whole-tree parent/leaf selection, expansion, search, clearing and keyboard handling, so it is reused. `department-source.ts` only adapts the authenticated department API to options. Stable UUID values remain in schema/accept/provide; labels use stored fullPath UUIDs. Reviewed adaptations include English copy, seeded labels, refresh on changed choice labels and trigger focus after selection. Provenance and consumer hashes are in `components/omni/source.json`; no new generic tree or popup is implemented.

All consumers were exercised against the isolated real API: configuration node/parent selectors, Job create, Job edit and Job list. Agent Dev Suite Run `20261117T162359Z-092b4a0b`, final round `20261117T163002Z-35c68946`, passed 35 department and 30 existing people assertions. Observed desktop expansion/search and mouse/keyboard parent/child selection, optional clear, Escape/trigger focus, empty/no-match and server-error/retry states, pending-save disabled controls, 390px expanded selectors, actual save/reload, rename, stale editor rejection and blocked child deletion. Form selections and list filters were inspected and changed through the mounted Agent accept/provide bridge using an isolated synthetic transport; live daemon/Codex App Server is not claimed. Job owner and the shared people consumers still save through the real API. Failed/cancelled test-transport rounds are retained; their owned records were cleaned.

Backend Run `20261117T162214Z-3b5238cf` verified exact ancestor membership, same-name isolation, historical migration, rename/move snapshot repair, cycle/deletion protection and concurrent job/config writes. Actual EXPLAIN with 50,000 transaction-local rows used the GIN index without recursion. Detailed protocol and delivery evidence: `docs/departments.md`. Production verification is recorded there after activation.

Production `departments-731b135` passed the real public HTTPS workflow in owned headless Chrome: Run `20261117T164047Z-ebc5b0b2` / 27 assertions, desktop and 390px configuration, Job create/edit and list tree consumers, parent/leaf selection, clear, Escape/focus, save/reload, rename/move snapshots and retained owner. Test identity had no existing job roles; owned departments/jobs and sessions were removed. Personal Chrome control was unavailable. Metadata preview/discovery/SQL passed 11 assertions in Run `20261117T164239Z-28906838`, final round `20261117T164445Z-a219268f`; locator failures remain recorded. Production receipts: `regression_test/acceptance/departments-production-2026-11-18.json`. No native CLI/live chat claim.

## Application funnel components — 2026-11-18

Builder owns the SQL metric matrix and its drilldown implementation in `builder/page/components/src/viz/`. The business template has only SQL/metric/dimension declarations, Page schema, composition and style. The Drawer is a verified copy-in from the installed Omni Builder `page/components/ui/drawer.tsx`, retaining Radix modal, focus and Escape behavior; its adapter uses the existing Page portal, English labels and lucide close icon. Source and adapted hashes are recorded in the dependency's component manifest. Existing Select and AutoTable are reused. No new generic popup, temporal picker, Runner component capability or Agent-only field state was introduced.

The existing AutoObject accepts explicitly declared observed `{value,label}` choice arrays, validates their return-schema references at build time, and emits stable typed values through the same accept contract. Existing static selectors retain their implementation. AutoTable permits cell composition without a second column schema. Tests cover all report selectors, each of 15 count buttons, grouped cells, zero results, exact member/activity pagination, unknown clocks, SQL/network error removal/recovery, modal keyboard trapping and Escape/focus restoration, narrow width and ATS embedding. The first focus restoration and overflow failures are retained in Run `20261117T170733Z-185d6805`. Final isolated round `20261117T172220Z-d6d9c425` passed 48 report GUI, 54 real SQL/persistence/permission and 12 existing Assessment GUI assertions; case-owned records were removed. Production final acceptance passed 48 further checks against the npx-installed Builder publication, including all 15 totals compared with a separate authorized SQL aggregation, each clickable count, grouped evidence, time/Job/owner choices, native Agent readback, network retry, keyboard/focus, 390px width, reload and ATS embedding. All 14 published files and the explicit browser build were verified. Signed bundle 0.2.35 / Skill 0.2.34 reuses native 0.2.16; a fresh installed funnel template compiled outside the checkout and its fixed component archive matched the upgraded project. Evidence is recorded in `packaging/verification/application-funnel-2026-11-18.json`.

## Compact funnel and actual date-range control — 2026-11-18

Period now uses the installed Omni `ui/daterange.tsx` mother: preset/custom inclusive string protocol, DayPicker month grids, two-click selection and reverse selection. English labels and the report's selected time zone are adaptations. Its manual FloatingLayer/mousedown code is replaced by the established shadcn/Base UI Popover; the library owns focus, Escape, collision and dismissal. The copy-in source/adapted hashes and mother calendar CSS are recorded. Report options use the same Popover with nested Select portals remaining inside it. There are no new Runner runtime capabilities or native temporal inputs.

Primary report filters are one compact row, with schema descriptions retained for Agents and accessible names retained for users. Time grain/zone are secondary options. AutoTable renders the SQL totals as a pinned Sum row under column headings, including zero/empty results; every summary/group count retains exact member/activity drilldown. Separate metric cards and the large filter panel were removed. Local Run `20261118T024039Z-57e44181` passed 62 SQL/time-zone/date-boundary checks; repaired round `20261118T024220Z-d84c7021` passed 57 GUI checks including custom and same-day calendar selection, keyboard end date, unfinished-draft Escape, reload, nested options, one-row layout, 390px and ATS embedding. The first narrow-width failure and its fix are retained: screen-reader labels needed the field as their positioning parent, so they stayed inside the toolbar's own scroll area. Production and installed release evidence is recorded separately after publication.

Production acceptance of this update passed 58 checks against build `3da35e9d-374d-4d1d-bab4-7f21a077b0b7`: all 15 Sum cells reconciled against a separate authorized SQL aggregation; custom calendar day matched SQL; unfinished drafts/Escape preserved the committed value; Sum and grouped members/evidence, More options, real native Agent observations, errors/retry, narrow calendar/focus, reload and ATS embedding passed. All 14 files and actual browser build were verified. Signed bundle 0.2.36 / Skill 0.2.35 was promoted; the installed consumer's 107 files were checked against the published hashes, and a fresh funnel compiled outside the checkout with the identical component archive. Evidence: `packaging/verification/application-funnel-compact-2026-11-18.json`.

## Sortable, shaded funnel matrix — 2026-11-18

The Group column is wider, single-line and ellipsized; the installed Omni `page/components/ui/tooltip.tsx` mother is copied with only package-local import paths and its source/adapted hashes. Radix owns hover/focus, Escape and collision behavior. The filter separator is removed. AutoTable's optional controlled sorting headers expose aria-sort and preserve column declarations; read-only consumers without sorting retain their plain headers. Report sort parameters compile before LIMIT/OFFSET and reset page/details; sort focus returns after the real SQL result. Column heat colors use full-filtered-group maxima, excluding Sum, and leave zero columns neutral. No new Page Runtime or backend capability is introduced.

Run `20261118T060013Z-8854e4e5` passed 86 SQL checks including 28 groups across two pages, stable ties, global ascending/descending order, page resets, safe direction validation and constant independent column maxima. Round `20261118T060208Z-a5ab4e36` passed 77 GUI checks including full hover/focus tooltip text, keyboard dismissal, header sort cycles, reload/Agent state, cross-page color equality, narrow popup containment and document overflow. The original tooltip pointer-path timeout is retained; the real pointer path now traverses intermediate positions so the library can close its hoverable-content grace area. Owned records were cleaned. Production evidence follows after publication.

Production final acceptance passed 92 checks against build `c13ddf26-b315-4297-ba93-694a9f6df0f2`, including independent SQL reconciliation of every column maximum, header/keyboard/Agent sort cycles and reload, full label tooltip/focus, removed separator, actual heat fills, neutral Sum, all existing metric drilldowns, dates, errors, narrow width and ATS embedding. The system view was also opened in table semantics with all 17 schema fields and a successful Data preview. Native discovery/SQL and the schema/grant checker confirmed the existing official registration; no metadata publication or backend deployment occurred. Signed bundle 0.2.37 / Skill 0.2.36 was promoted, the npx-installed files verified against publication hashes and an installed funnel built outside the checkout with the identical component archive. Evidence: `packaging/verification/application-funnel-heatmap-2026-11-18.json`.

## Compact chat session header — 2026-11-18

Inspected Omni common-components and the actual navigation.tsx Accordion/Tabs mother sources. The uncontrolled native-details Accordion cannot coordinate hover, session selection and incoming asset drafts; Tabs uses permanent horizontal space. Reused the existing assistant-ui Base UI Collapsible adapter, installed shadcn Button/Input and assistant-ui ThreadList. The unchanged Collapsible adapter is also consumed by reasoning, tool fallback and tool groups. ThreadList has only CodexChat as a consumer; its optional disabled/showNew props preserve defaults. Library selection and consumers are recorded in components/assistant-ui/session-switcher-source.json. No mother source, backend protocol, schema or Agent state is duplicated.

The title shows the selected daemon session, with an in-flow, height-limited searchable history panel. Mouse entry opens it; pointer leave has a 240ms grace period; session selection and focus changes retain it; pointer leave closes it even after mouse selection, and Escape returns focus to the title. New/close remain available in the header. During an active response or history load the existing switching restriction remains, with disabled library buttons. Reconnection clears stale transport feedback. Component/source gates, derivation, typecheck and build pass. Per user instruction, final interaction acceptance is performed directly in production after committing a rollback point; the first local connection attempt's missing Python environment was corrected, and no local acceptance pass is claimed.

User refinement: clicking a session (including the active row) keeps history expanded. Selection and blur no longer dismiss it. Mouse leave closes it after the grace period and restores focus if it was inside the hidden panel; keyboard Escape remains available.

Production final acceptance: `chat-header-6a8f87f`, source `6a8f87fda6db31259fef60e3b925adb9558ee205`. Signed-in Chrome verified mouse hover, two real daemon sessions, switching while keeping history expanded, active marking, pointer-leave dismissal, keyboard selection/Escape/focus return and 390px containment. Observed the tinted history surface/shadow and actual in-flow displacement (history bottom 183px; chat top 184px). Prior production rounds verified two live App Server replies, history reload, draft preservation, disabled actions during generation and no-match search. The final version reloaded both replies from daemon history. No recruiting data was changed. The original production rollback remains `funnel-513e495`; the existing server/Runner were reused, Semantics was unchanged, all thirteen web files were verified, and fresh-DB preflight plus database backup passed. Production network-error recovery, first-ever empty history and concurrent background runs are not claimed. Receipt: `regression_test/acceptance/chat-session-header-2026-11-18.json`.

## Session history browsing refinements — 2026-11-18

Reuses the previously inspected assistant-ui ThreadList and Base UI Collapsible; no shared mother or protocol changed. CodexChat remains the only ThreadList consumer. Selected rows now use an entire-row fill and light surface shadow. The scrolling fieldset is separated from the search region in the existing flex composition. Downward wheel intent or actual list scroll expands the in-flow history to the assistant bottom; the Thread remains mounted with zero layout height. Closing resets browsing. Mouse exit closes immediately without a height transition; opening keeps its 180ms transition. The source decision manifest records this transient state. Build gates and production acceptance are recorded after publication; no new local GUI acceptance is claimed.

## Application channel source — 2026-11-18

The installed Omni Builder mother `development/omni-runtime/page/templates/pages/_shared/auto.tsx` was inspected before implementation. Channel source reuses its existing `f.tree` / `AutoInput.TreeSelect` through the authenticated hierarchy adapter and scalar UUID field; schema, GUI drafts and Agent accept/provide share that one value. Settings, Add to job from both profile contexts, Job Add candidate and current Application editing are the affected consumers. Source hashes and inventory are build gates.

The shared tree now hides stale roots/search hits while a new search is debouncing or loading. A fast keyboard selection otherwise chose the first old root after typing a filter. Application source editing replaces the canonical API response in its mounted records and returns focus after save, without unmounting the profile. An Escape event boundary closes only the nested tree, leaving Add to job open. Department consumers are included in regression because they share the mother. New controls use the existing overlay and selection behavior; no browser date/select replacement or new generic field implementation is introduced.

Acceptance is recorded with the scoped Dev Suite Run and production receipt in `packaging/verification/channel-sources-2026-11-18.json`. That receipt, rather than this selection rationale, determines which interactions have passed.

Production acceptance of browsing refinements passed on `chat-browsing-9ec579f` (`9ec579fb14ffaa6fb6d8298736d8220ae634fef5`). The latest channel-source baseline was merged first; its production server/Runner and current Semantics were preserved. Signed-in Chrome verified full-row active fill/shadow, a 340px compact panel, downward wheel expansion (history bottom 924px, assistant bottom 925px), actual subsequent list scrolling (scrollTop 925px) with search fixed at 63px, retained expansion on session selection, immediate pointer-exit dismissal and compact re-entry with the unchanged 0.18s opening transition. At 390px, document width remained 390px and full history reached 843px of the 844px assistant. Keyboard selection, Escape/focus return, no-match search and reload of both title and real daemon-served response passed. No new Agent turn or recruiting write was made in this refinement; generation-time disabled/error, fresh empty history and tool/attachment mappings were not re-tested. Build gates passed 85 component modules / 15 mother files, eight required component tests, three prompt tests and 32 semantic page audits. Thirteen released files and the HTTPS HTML matched the manifest; fresh-database preflight and backup passed. Receipt: `regression_test/acceptance/chat-history-browsing-2026-11-18.json`.

Channel source acceptance completed in scoped Run `20261118T094154Z-22e65e5e`: 41 source GUI, 14 source API, 77 existing funnel GUI, 86 SQL and 35 shared Department GUI assertions passed in their final selected rounds. Mixed metadata tooling passed 30 checks. Headed production Run `20261118T100116Z-917c101e`, final round `20261118T100621Z-20f84db2`, passed 40 assertions through public HTTPS, real API, native report observations, exact drilldown, ATS embedding and source table preview. Owned fixtures were removed and the short-lived browser session revoked. Original failures remain recorded.

## Scroll expansion motion — 2026-11-18

The existing Base UI Collapsible and assistant-ui controls are unchanged. The host measures compact/final flex heights and, before paint, interpolates max-height using the browser Web Animations API for a configured 240ms decelerating transition. Effect cleanup cancels it on dismissal; reduced-motion preference bypasses it. Production `chat-motion-92e6b44` passed desktop geometry sampling (188 → 299.7 → 574 → 740.8 → 835.8 → 883.2 → 907.1 → 915.3 → 923.1 → 924.7 → 925px), releasing max-height back to none. Search stayed at 63px. Exiting after an observed 300.96px intermediate frame collapsed to the 55px header with no lingering max-height. At 390px, intermediate heights progressed from 188px to 843.4px while document width stayed 390px; keyboard selection, actual daemon-history restore and Escape/focus return passed. No new live turn or business write was made; reduced-motion preference and transport mappings were not re-tested. Required typecheck/build/source gates passed; all thirteen frontend files were verified, HTTPS HTML matched, and fresh-DB preflight/backup passed using the existing server/Runner. Receipt: `regression_test/acceptance/chat-history-motion-2026-11-18.json`.

A subsequent parallel Chat frontend release reused this channel backend and retained all channel feature files unchanged. Read-only headed production round `20261118T101142Z-9c550440` passed 8 more checks against the current `chat-motion-92e6b44` release: Settings tree, source-filtered native report state, all configured source IDs, the 20-field system view and its SQL preview. The second temporary session was revoked.

## First native scroll and expansion — 2026-11-18

ThreadList still uses the inspected assistant-ui and Base UI controls; CodexChat remains its sole consumer. An ordinary native div now scrolls the list outside the disabled fieldset. Expansion starts from the actual scroll event once native movement exists, without preventing wheel input, replaying deltas or assigning scrollTop. Short non-overflowing lists honor downward browsing intent. Search remains a separate fixed sibling; the measured 240ms animation is unchanged. The source manifest documents this composition.

Final production `chat-wheel-d0959b0` passed a single first gesture at desktop (scrollTop 0 → 92.5px during continuous expansion to 925px), a second equal gesture (185px) and equal reverse gesture (92.5px). At 390px, the first gesture moved 84.5px while continuously expanding to 844px; the second equal gesture reached 169px. Search remained at 63px throughout. Reopening and a micro gesture moved 9.5px immediately. Pointer-exit dismissal, keyboard PageDown browsing, keyboard session selection retaining expansion, Escape/focus, real daemon-history restore and short-list expansion passed. Native disabled behavior remains supplied by the existing fieldset but was not forced during new generation in this refinement. No business writes or new Agent turns were made. Earlier replay/synchronous/deferred attempts failed the first narrow gesture checks; their release names and observations remain in `regression_test/acceptance/chat-first-wheel-2026-11-18.json`. The final build passed source/forbidden-control, semantic, typecheck and required test gates. All thirteen web files and the active HTTPS entry matched; fresh-DB preflight and database backup passed using the existing server/Runner.

## Contextual Application picker — 2026-11-18

Selection rationale and count grain are recorded in `docs/application-menu.md`. The Omni single-level menu was inspected; the existing installed Base UI/shadcn menu is used because this interaction needs nested submenus. Stage and channel commands reuse the existing page schema, canonical UUID values, single controller and API actions. Channel ancestors are composed from stored parent links using library submenus; no custom overlay, keyboard engine or Agent-only field is introduced. The existing Omni Tabs gains optional accessible-label/description props only. Its selection and keyboard implementation remain intact.

Acceptance results are recorded in `packaging/verification/application-menu-2026-11-18.json`; this rationale alone does not claim browser interactions passed.

The final isolated menu round passed 42 assertions for hover and keyboard cascades, target isolation, save/reload, archive/restore, disabled archived stage, empty/count-error/retry states, count updates, 390px layout and the actual mounted controller through an isolated synthetic transport. Existing pipeline, channel-source and affected activity cases also passed. Production release `application-menu-7faa251` passed 56 assertions in headed Chrome through strict public HTTPS, including nested source selection, editing another Application without navigating, persisted reload, actual tab counts, narrow menus and Escape. The real native daemon/Codex App Server returned ready/history; native page reads, visible draft fills and the named save action shared the same target and values. No new chat message was sent. Owned records were removed, the short-lived browser session revoked and isolated services stopped. Initial hover failures remain recorded; the final composition uses the library's 180ms close grace. All thirteen current frontend files matched deployed bytes; historical hashed assets remain for existing clients. The selected metadata replay made no changes or restarts.

The follow-up pencil interaction disables Base UI's existing `openOnHover` option for the job edit trigger. Job selection and editing are sibling library menu items, with no nested interactive button or custom popup logic. CSS reveals the pencil on row hover or keyboard focus and keeps it visible without a hover-capable pointer. The shared shadcn adapter adds only an optional indicator node, defaulting to its original chevron; ApplicationMenu is its only submenu consumer. Other Menu consumers retain their defaults. Isolated Run `20261118T125813Z-35a1cc9c` passed 48 assertions, including row/icon hover without popup, click activation, keyboard activation, Escape returning focus to the pencil, persistent edits, disabled/error/empty states and narrow layout. Production `application-edit-b077cac` passed 60 assertions in headed Chrome through the public HTTPS origin (Run `20261118T125945Z-809a33e8`), including hover-only icon visibility, explicit click, native draft/action sharing, actual save/reload and 390px cascades. Server/Runner bytes were reused; all thirteen new frontend files and the HTTPS entry matched. Owned fixtures/session/profile were removed and isolated services stopped. Physical touch was not exercised. Receipt: `packaging/verification/application-menu-pencil-2026-11-18.json`.

## AG Grid funnel matrix — 2026-11-18

The user explicitly selected AG Grid. The Builder adapter uses the actual `ag-grid-community` and `ag-grid-react` 36.3.0 libraries, including Infinite Row Model, bounded 25-row SQL blocks, six cached blocks, native sort headers and pinned Sum/Group. Existing Omni controls (date range, Select, Radix Tooltip/Drawer) retain their source manifests and canonical accept/provide state. AG Grid and its adapter compile into the portable component archive; Page Runtime is unchanged. Header/Sum backgrounds are explicitly opaque, the matrix is taller and the unnecessary explanatory footer and matrix pager are removed. AutoTable remains only in the bounded detail/evidence drawers.

Scoped Run `20261118T133638Z-a997d9d0`, final GUI round `20261118T134931Z-e19ede01`, passed 85 report interactions; round `20261118T134816Z-6ca2f581` passed 86 SQL assertions and 42 shared Channel source interactions. Scrolling to the second block made exactly one SQL request and scrolling back made none. Fixed header/Sum positions and opaque backgrounds, global sorting/reload, all 15 drilldowns, date controls, error/retry, tooltips, narrow width and ATS embedding passed. Original repair rounds remain in the run record. Component-source/forbidden-control and TypeScript build gates passed; ten Builder packaging tests passed. Production/release evidence follows in the verification receipt.

Production acceptance caught a stale AG Grid request overwriting an Agent sort change. The adapter now treats canonical Page sort parameters as authoritative and uses grid callbacks only to request a block. Repair round `20261118T135301Z-e7213806` passed 88 GUI assertions, adding native Agent changes between different sort metrics. Candidate bundle 0.2.39 was uploaded but never promoted; the corrected release is bundle 0.2.40 / Skill 0.2.39, reusing native 0.2.16.

Final production acceptance passed 97 checks against build `b1f9d9f3-4de4-4aab-a083-9b17609d794d`, plus seven installed-consumer checks covering the empty AG Grid overlay, fifteen zero totals, exact empty drilldown, enabled loaded counts, disabled stale counts during a real pending refresh, and browser build verification through the newly installed Builder. Header/Sum opacity and positions were checked while actual rows scrolled beneath them. All fourteen static files were verified. Signed bundle 0.2.40 / Skill 0.2.39 was promoted and the GitHub release verified; all 110 npx-installed files matched publication hashes. A fresh funnel outside the checkout built with the identical portable component archive. Three business files matched byte for byte; the generated schema differed only in the quotation style around its title. QA sessions were revoked, owned fixtures removed and isolated services stopped. Evidence: `packaging/verification/application-funnel-ag-grid-2026-11-18.json`.
## Continuous trackpad correction — 2026-11-18

The prior first-wheel acceptance is invalidated for the user's continuous two-finger gesture over history rows. Separate simulated wheel inputs and nonzero scrollTop did not prove that a single latched gesture continued. Source inspection found that the first scroll changed two ancestors from block to flex, changed flex sizing, and resized the native viewport while that gesture was in flight. The intervening title/search wheel forwarding did not address this reported path and is removed.

The revised composition keeps the native div viewport mounted at its final available height from initial reveal onward. Its ancestors retain the same display/flex layout. Non-scrolling overflow:clip boxes reveal more of the already-laid-out content; only their heights/clip bounds change. The 240ms outer reveal, 180ms hover entry and immediate dismissal remain. Host/content ResizeObservers preserve available height and compact result sizing without depending on browsing state. Keyboard focus reaching a clipped row reveals the panel. The library still owns focus, list actions, disabled fields and disclosure; no wheel replay, default prevention, native wheel listener rebinding, or scrollTop assignment remains. Structural verification is distinct from continuous physical trackpad acceptance, which is not claimed from discrete wheel automation.

Published as `chat-stable-73cc03f`, preserving the concurrent Application edit changes and reusing the existing server/Runner. Typecheck and required build gates passed; all thirteen production web files and the active HTTPS entry match the committed build. Production Chrome restored real daemon/App Server history. A single discrete wheel observation confirmed that the native viewport stayed at top 105px and height 751px while the outer disclosure grew from 395px to 869px; search stayed at 63px. This checks the corrected layout invariant only. Physical continuous trackpad acceptance remains unconfirmed. Receipt: `regression_test/acceptance/chat-stable-viewport-2026-11-18.json`.

## Semantic asset type tabs and protected writes — 2026-11-17

Reused the unchanged Omni navigation Tabs mother after inspecting its common-components contract and actual source. The existing `type` parameter remains the single URL / accept / provide value; PageFilters excludes only its duplicate select renderer for this page. All other PageFilters consumers keep their existing search/select rendering. Tabs own arrow/Home/End focus and activation. Asset icons now use both distinct shapes and colors (table blue, page purple, API orange, wiki teal); the small visual type suffix is removed while accessible type text remains. No generic control implementation changed.

Local signed-in native Chrome acceptance against the real API verified direct selection, right-arrow Pages/APIs and End Wikis / Home All, correct filtered results, the empty Wiki result, reload retaining Tables, and a 390 × 844 viewport with all five tabs visible. The desktop system Applications detail showed its blue database icon, schema and no Update data action. Browser extension/in-app automation timed out; native CUA verified the workflow without changing permissions. Deployment and production API checks, plus the blocked production browser verification, are recorded in the corresponding receipt.

The update action now requires a ready table returned by the authenticated personal-table registry. Backend writes already resolved table IDs with the authenticated owner; an additional fail-closed check now requires both the canonical personal asset path and that owner's dedicated physical schema/table before append, batch, completion, registration or cancellation. Isolated integration Run `20261117T113926Z-c75df3f9` passed 39 asset assertions plus 15 recovery, 10 migration and 22 import assertions (86 total). It deliberately redirected only a case-owned registry binding toward a public system table; append, import batch, completion and cancellation were rejected, the system table survived unchanged, and the test restored its registry before cleanup. A public semantic path binding was rejected too. No production registry was modified.


Deployed `asset-types-50f93e9` from `50f93e9922f00d46cba6d805288937c466c2b839`. Fresh isolated-DB preflight, the production DB backup, activation, health/auth boundaries, registered-client SQL smoke and owner-table listing passed. All 13 deployed frontend files match the locally accepted build's manifest; Semantics and the page runner retain their prior bytes/provenance. The Linux server was built offline from the exact lock after copying registry index cache metadata; no dependency version was changed. A disconnected SSH build was safely resumed as a detached build, which completed successfully.

Production browser verification is **blocked**, not passed: native navigation, reconnecting Chrome, and a full CUA reset/inventory request each timed out after 30 seconds. The production public-table and owned-table visual checks could not be observed. Local native-browser desktop/narrow checks are passing; they are not represented as production UI acceptance. Additional SQL Run `20261117T114622Z-8dae6593` passed 48 assertions. Receipt: `packaging/verification/asset-types-and-protected-writes-2026-11-17.json`.


## Page Agent actions, source recovery and restored asset types — 2026-11-19

Recovered the previous colored asset icons / flat Omni type Tabs and protected table-write changes from `50f93e9` into the primary checkout, retaining the newer department choice filters, AG Grid report, and chat stable-history viewport work. All additional Git worktrees were removed after preserving their commits; old live-chat directory names are filesystem aliases to the primary checkout. Root instructions and build/release gates prohibit future worktree builds and uncommitted delivery. The historical production-browser blocker above is resolved for this deployment: native Chrome verified the affected controls against the current production API.

The new common top-bar actions reuse the existing shadcn Button and existing Tiptap structured-prompt field. The inspected Omni semantic components provide data/schema controls but no suitable chat instruction-composer primitive. No new generic control was built. Fixed reference capsules and the labeled User instruction Input live in the same Tiptap document and serialize through the same send path. The manifest retains the original input/mother sources and records the added host behavior. Type filtering keeps the existing single URL / accept / provide value through Omni Tabs; public table mutations remain blocked in the backend as well as hidden in the UI. The Portable page / Open independently host banner was removed.

Native Chrome production acceptance selected Tables and Pages, exercised End to the empty Wikis result and Left to APIs, observed the colored icons and personal-before-public tree, verified no Update data on public Applications and its presence on personal Metrics, and loaded the existing Application funnel without the removed banner. Both top-bar actions inserted the actual semantic path and page URL in removable fixed capsules. User instruction received focus and accepted typing. A real production Give it to agent turn read only the specified contract and returned its filter parameters; its response persisted through browser reload. Build another one inserted the exact registered fork command and Builder module guide. The unsent acceptance draft was cleared. Local 390 × 844 acceptance verified all type tabs and wrapping header actions; desktop was restored.

Page publication now saves an immutable, hash-verified original source snapshot tied to the compiled build. Source metadata lives in PostgreSQL and bytes under `ATS_PAGE_FILES/.sources/<build UUID>`, outside the public compiled-file route. Built-in page source references are assembled from committed public frontend/contract files outside the web root. All four existing production MF pages had matching authored source/compiled receipts and were backfilled through the installed registered Builder; their active build bindings remained identical. The production funnel source was then retrieved into a new project and successfully checked/built into fourteen files without publishing another production asset.

Actual native Agent acceptance forked, edited, built, published and observed a separate local fixture page while preserving the original. It caught two sandbox transport omissions and an npm configuration failure. The corrected signed bundle 0.2.43 / Skill 0.2.42 / runtime 0.2.18 was rebuilt, independently downloaded/installed/started, promoted and published through the normal GitHub distribution. Native dependency preparation installs only checked locks without install scripts; compiled verification reads fixed-origin build files and returns checksums. The Agent’s network access remains disabled. The final real Agent turn ran ordinary build and verify --browser with ATS_PAGE_BRIDGE enabled: dependency preparation passed, all fourteen static files matched, and the published page was observed. The cold dependency cache also passed (23.35 seconds). All 111 npx-installed Superpower files and the separate Builder entry matched published provenance; the managed production-origin runtime was restarted.

TypeScript/build, component-source/forbidden-control gates, 8 frontend component tests, 11 page contract tests, 6 prompt tests, 14 server unit tests, 12 native tests (one existing ignored), 51 packaging tests, formatting and Clippy passed. Scoped Dev Suite run `20261118T160511Z-8eb48e76` retained 86 passing personal-asset checks; mounted-runner repair round `20261118T161158Z-3bd9f0e2` passed 23 source/publication assertions including foreign writes, immutable source, exact static 404, recovered authored code and new page identity. Original failed attempts remain in their run/release records. Owned local pages, source files, generated projects, verification tab and test processes were removed. Production pages/data remain. Receipt: `packaging/verification/page-agent-actions-2026-11-19.json`.

## Resume upload and project fields — 2026-11-19

Omni Builder's common-component manual was checked before implementation: there is no document upload control. New Talent composes the installed shadcn Input (file), Field/FieldLabel and Button. Parsed values enter the existing shared form controller, including page observation and normal submission. The shared resume schema adds optional education dates/description and projects; all consumers retain the existing SchemaFields and Omni month controls. Existing resumes without those optional fields remain valid. Production verification passed through the authenticated real API; the observations and release receipt are below.

## Embedded page parameter synchronization — 2026-11-19

The shared ATS iframe adapter assigned `page.params.query` to the router pathname. A sort therefore changed the asset identity and reloaded a nonexistent published page. The adapter now updates only URL search and retains pathname/hash and the iframe source. No generic control, copied component, Page Runtime or user report implementation changed. Dev Suite Run `20261119T053338Z-2484b01c` preserves the exact broken URL in round `20261119T053422Z-9b98010f`; repair round `20261119T053515Z-05c84a09` passed 24 real-API checks for embedded sorting, date filter/reset, stable runner identity, zero document/open-asset requests, conversation hash, explicit reload and narrow width. Frontend typecheck, build gates and twelve page-contract tests passed.

Production `page-params-9f632d2` retains the previously deployed resume features and server/Runner bytes, with no Semantics restart. The actual user Chrome tab loaded the new entry, cycled descending/ascending/unsorted, changed the date filter, reset, and reloaded a sorted query successfully. Thirteen generated frontend files matched the responses served by the production API. The real public HTTPS browser workflow was verified separately from that loopback byte check. No recruiting rows were written. Receipt: `packaging/verification/embedded-page-params-2026-11-19.json`.


Resume upload delivery was verified on `resume-upload-d6d36f1`, preserving the concurrently delivered `9f632d2` page-parameter fix. The new backend source is `cb3d791`; later releases reused its verified identical binary. Semantics published the seven generated page definitions without rebuilding its binary/browser; a subsequent publication was a no-op. The original plan was refused after source changes, then regenerated rather than bypassing its guard.

Actual browser observations: the supplied PDF filled 1 work entry, 2 education entries and 5 projects. During parsing, upload and Create Talent were disabled. An oversized file showed its size error; a corrupt PDF returned the real reader error; both preserved the imported Name. Cancel discarded the late reply, and retry succeeded. The desktop project month supported ArrowDown/Enter browser key events, Clear, Escape and focus return; unknown project/education dates did not become Present, while the existing work-end Present convention remained. Native OS keystrokes were unavailable; no native-keystroke claim is made.

The initial 500px window exposed an existing shared Select popup clipping at the viewport bottom: its fixed 24rem height ignored Radix's available-height value. The reviewed copy-in patch now uses the smaller of those values; Radix still owns selection, keyboard, scrolling and focus. Shared consumers are Omni AutoInput enum selectors and temporal month/year/time parts through the same Select export. On the deployed fix at width 500, the expanded month popup fit inside the actual 757px-high viewport (bottom 751px), Escape restored focus, and the profile had no horizontal overflow.

An owned synthetic-contact Talent was created through the human form. A full reload and authenticated API read retained five projects, two education entries, education descriptions and multiline text; the project card rendered all five entries. The actual saved values also passed the shared accept/provide observation contract. That contract check is not a live native Agent authorization test. Cleanup deleted exactly the fixture identified by its UUID, synthetic Name and synthetic Phone; the authenticated API then returned 404. Production records were not used as write fixtures.

Checks: 16 Rust tests, workspace Clippy, formatting, 12 page-contract tests, component source/forbidden-control gates, TypeScript and the production frontend build passed. Public parser readiness/docs, ATS health and signed-out upload rejection passed. Parser/LLM credentials were absent from the built web assets. The Tencent parser's sample peak was 1,218.5 MiB with no container swap or OOM. Receipt: `packaging/verification/resume-upload-2026-11-19.json`; raw private evidence remains in the OCR project's `.trial/runs/0010-tencent-deployment/`.

## Chat tool groups, images and semantic mentions — 2026-11-19

Inspected Omni common-components and its scalar/choice/entity controls. Inline semantic chat references reuse the existing Tiptap document and promptField atom; Base UI 1.9.0 Combobox/Popover owns searchable selection, dismissal, keyboard and focus. The authorized Semantics catalog remains authoritative. Image paste/drop reuses assistant-ui SimpleImageAttachmentAdapter, ComposerAttachments, AttachmentPreviewDialog and existing user Image rendering. No native picker or handmade menu/calendar/overlay is added. Copy-in selection and state boundaries are recorded in structured-prompt-source.json. CodexChat is the Thread consumer; StructuredPromptInput remains its single ordinary/template input. Default text-only Thread behavior and page RPC limits remain intact.

Reviewed isolated Run `20261119T071358Z-44f414b3`, repair round `20261119T071521Z-a17511d0`: actual catalog error/retry, no-match state, Escape/editor focus, keyboard selection, narrow popup bounds, clipboard image-only send availability, decoded preview, removal/empty disabled state, real native vision of an image above 64 KiB, exact outgoing semantic path, real metadata tools in a collapsed group, expansion and image/tool history after reload all passed. The first round exposed the copied thumbnail's remove hit-target covering preview center; increasing the tile fixes the real interaction rather than bypassing pointer checks. Historical failure remains recorded. Production verification is recorded separately after publication.

Production acceptance completed against `chat-input-9bcb879` with installed runtime 0.2.19 / Skill 0.2.44 (signed bundle 0.2.45). The user’s original report history now displays an expandable 8-call group. A new owned acceptance conversation used native macOS Preview copy and Chrome Cmd+V, opened/dismissed the image preview, selected the real funnel table with @, and received a correct asset-definition response and red/green/blue vision result. A full reload restored the image and native history. Thirteen HTTPS frontend files matched; the ATS backend and Runner bytes/source were preserved. See `regression_test/acceptance/chat-interactions-2026-11-19.json`.


## Chat display_to_user cards — 2026-11-19

Selection: reuse the existing react-data-grid SQL preview, extracted as SqlResultGrid for both Semantics and chat. Omni QueryTable requires business row schemas; the existing positional SQL adapter preserves runtime columns and duplicate labels. Omni Dialog is business-canvas scoped and excludes the assistant; the installed shadcn/Base UI Dialog supplies viewport expansion, keyboard, Escape and focus return. No mother component or dependency was added. The assistant-ui ResultContent extension displays cards outside collapsed tool logs. Source decisions are recorded in structured-prompt-source.json and docs/display-to-user.md; inventory gate covers 90 JSX modules and 15 verified mother files.

Local actual API/Codex acceptance: Run 20261119T084324Z-52b51ba5 passed 17 assertions for final page parameters, direct page restoration without daemon requests, XML-sensitive values, duplicate SQL labels, exact integer, empty/error display states, desktop/narrow expansion, keyboard selection, Escape/focus and real session-history reload. Run 20261119T084827Z-640d2dd6 passed eight additional assertions for a native XML record above 14000 characters in live/history, expanded keyboard column resizing and the shared Semantics SQL preview at desktop/narrow width. No business records were written.

Production release display-to-user-b3dfb29, Skill 0.2.45 and runtime 0.2.20: signed-in native Chrome verified real page/SQL script output, Jobs → recorded Talent filter restoration, inline and expanded SQL, duplicate columns, exact 9007199254740993, quoted XML-sensitive text and NULL. A full reload restored both cards. At 390×844 the historical expanded table fit the viewport and horizontal scroll revealed remaining columns; Escape returned focus to Expand. Viewport override was reset. Production SQL used an aggregate with WHERE false. The first query included the prompt's sentence period and was correctly rejected; the Agent removed it and completed the read. No production writes were made.

Checks passed: TypeScript, component source/inventory/forbidden-control gates, semantic drift checks, frontend build, 12 page tests, 13 prompt/interaction tests, 56 packaging tests, 16 native tests (one explicit external-network test ignored), cargo fmt and workspace clippy. Signed-channel download/install/reuse/start/stop acceptance passed. Fourteen deployed web files matched their source manifest. Backend, Runner and Semantics were preserved. Exact release and production session evidence: regression_test/acceptance/display-to-user-2026-11-19.json.

## Current page reads and display records — 2026-11-19

Pure page reads now observe the mounted target and its visible section/editor. Omitted/null or empty parameters never navigate, apply values, submit or print display XML. Returned parameters describe the current state, including unsaved drafts; they are not read inputs. Nonempty patches retain the existing apply path and page card. Explicit `--open` opens a page without inventing field values. No controls or mother sources changed; the inventory remains 90 JSX modules and 15 verified source files.

Reviewed native Run `20261119T093934Z-b0e42afb`: all 25 assertions passed against the signed installed candidate, real Codex App Server, API and Semantics. Separate omitted/empty-parameter reads produced no XML or duplicate cards; applying filters produced one card. SQL inline/expansion, keyboard/Escape/focus, narrow width, direct page replay and history remained passing. The actual daemon/browser also observed an unsaved create-form draft without field/record inputs and rejected a closed target with `PAGE_NOT_ACTIVE`, preserving the route and making zero candidate writes. Visible Application section selection is covered by the page bridge tests, not claimed as an exercised production detail workflow.

Production `page-read-3bff2af`, Skill 0.2.47 and runtime 0.2.21 were verified in signed-in native Chrome. Two separate page reads retained `display-read-fix-original` and produced zero cards; a subsequent filter patch produced exactly one, retained after full reload. A parameter-free create-form read returned the typed, unsaved name and observed phase without another card. Its draft was cleared without saving; the historical page card restored the exact filtered list. All 14 deployed frontend hashes matched; backend, Runner and Semantics were preserved. TypeScript, 15 page tests, 60 packaging tests, native tests, build/component gates, fmt/clippy and signed consumer installation passed. Fixture helpers were stopped and the normal runtime retained. Receipt: `regression_test/acceptance/page-read-display-2026-11-19.json`.


## Explicit page-state command — 2026-11-19

The Skill now exposes `get_page_state.py ASSET_PATH` for parameter-free current-state reads. `invoke_a_page.py` requires an explicit open or a nonempty patch. No frontend components, state protocols or native runtime bytes changed. Existing production regression consumers were migrated to the named read command; their prior trial maturity remains unchanged.

Reviewed Run `20261119T103009Z-0e7b935a`: 25 native assertions passed, including the named read without XML, one subsequent page card, SQL expansion/history/replay, draft observation and closed-target rejection. All 63 packaging tests passed. Signed bundle 0.2.49 / Skill 0.2.48 reuses runtime 0.2.21 with identical archive SHA. Native Chrome production verified the actual named command, observed search value, zero live/history page cards after full reload and unchanged filters. No business records were written. The default `data/artifacts` cwd was traced to the existing chat host configuration and retained. Fixture processes were stopped. Receipt: `regression_test/acceptance/get-page-state-2026-11-19.json`.

## Native Agent providers — 2026-11-21

The assistant now selects Codex, MyFlicker and WorkBuddy. The selector reuses the existing Omni Radix Select mother component, with provenance in `session-switcher-source.json`; it shares the provider state used by the socket and URL. Switching clears the in-memory conversation and draft, and is disabled during a response or history load. No mother component, dependency or second conversation store was added. Inventory remains 90 JSX modules and 15 verified mother files.

Reviewed Dev Suite Run `20261121T151921Z-a9a58c75`: 14 provider assertions passed for keyboard selection, Escape/focus, 390px popup bounds, provider isolation, real MyFlicker reply/history/reload and WorkBuddy native account/sign-in state. The same run retains 17 passing Codex assertions for live tools, semantic capsules, image input above 64 KiB and native history. Earlier keyboard timing and reload failures remain recorded; the latter exposed a real sidebar initialization bug which was fixed. Eleven harness contracts cover scoped native lists, unknown sessions, complete history cursors, ambiguous-send protection, fresh login-tab binding, disconnect recovery state, exact MCP display results, native reasoning visibility and typed MyFlicker call/result identity. Native tests, TypeScript/build, component gates and 63 packaging tests passed.

Production `agent-harness-f72219c` verified the three choices, active-turn disable, provider clearing/reload, real Codex and MyFlicker replies and native history in signed-in Chrome. MyFlicker also returned its scoped native session list and completed a fresh official login. Its native daemon intermittently disconnects; read-only ATS tool probes hit that failure and are explicitly not accepted. The product clears the busy state, keeps history available and requires a new health check without replaying a send. WorkBuddy correctly presents its official sign-in and hides the composer; its model/tools/images remain unaccepted until the user confirms WeChat login. No business records were changed. Backend, Runner and Semantics were preserved. Exact versions, release receipts, limitations and rollback anchors are recorded in `regression_test/acceptance/agent-harnesses-2026-11-21.json`.

### Permission Center directory pickers

Omni Builder common components were reviewed. The fixed multiselect lacks search, and the searchable variant expects an Omni function source. The existing ATS Base UI Combobox adapter now serves role members and resources, audit user lookup, Permission Center asset grants, and Semantics Access Policy. It preserves canonical IDs in the saved payload and uses directory labels and resource paths for search. Base UI owns keyboard, focus, selection, and dismissal.

Real isolated API browser checks exercised new role creation, selecting multiple members and an asset and catalog, removal, disabled state during save, reload and edit persistence, user audit, both grant editors, keyboard selection, Escape and focus return, empty results, directory failure and retry, and the 390px layout. Semantics grant writes were verified through save, reload, and removal.

### Static permissions resource tree

Omni Builder common components were reviewed. The Permission Center reuses the Semantics browser's installed rc-tree library and path-tree builder for Roles and Assets. Only the server's static resource list supplies options. Catalog checks save the catalog path and rely on server-side inheritance. Keyboard selection with End and Space, expansion, search, empty results, disabled state, save and reload, Assets catalog navigation and 390px width were verified against the isolated real API. Role and grant writes both rejected runtime and business-record paths.

## Enterprise AI workspace · 2026-12-24

The launcher, directory and office applications share the session, navigation shell and page contract. The standalone `omni-builder` installation was unavailable. Selection used the actual [Omni manifest](../frontend/src/components/omni/source.json), copied mother components, registered data adapters and [Builder guidance](../skill/recruitment-superpower/builder/page/components.md). The inventory was regenerated after reviewing the new surfaces. The build verified 116 JSX modules and all 15 recorded mother files.

| Surface | Components and rationale | Exercised against the local API |
| --- | --- | --- |
| ATS shell, office rail, phone header | shadcn dropdown menu and Router links for grouped navigation. Base UI dialog for unsaved changes. Omni field controls do not provide routing. | Open from ATS, check both domain groups and all six routes, arrow keys and Escape, trigger focus, stay with an unsaved profile, return from a phone-sized directory, fail discovery once, retry, delay unread responses, disconnect and catch up. |
| `/people` and `/people/:personId` | SemanticControl for search, tabs, text, department and account selection. The shared Omni tree adapter, registered people and rc-tree supply ID-based paths. Avatars are shadcn. | Filter an ancestor and team, open the department picker, select a department and manager, keyboard dismissal, save, reload, read and edit the same profile through the Agent bridge, reject stale changes, start a direct chat, verify a 390 px list. API cases also check clearing, admin scope and cycles. |
| `/messages` and `/messages/:id` | SemanticControl for search, tabs, group options, people, text and composer. shadcn menus, dialog, input, avatars and buttons. TanStack Virtual bounds long room lists. | New group selection, nested popup dismissal, empty and disabled controls, Shift+Enter and Enter, quote, reactions, editing and recall, invalid and valid attachments, retry after a lost response, direct conversation, search and jump, different assistant identities, sender-only links, 390 px inbox and thread. |
| `/docs` and `/docs/:id` | [Docs](office-docs.md) records how ProseMirror, Tiptap and the shared controls divide editor and form responsibilities. | Formatting, table persistence, active selection replacement, two-account concurrent editing and revocation, comments, permission picker, version preview, offline and generation recovery, phone widths. |
| `/sheets` and `/sheets/:id` | [Sheets](office-sheets.md) records grid virtualization, the formula editor, workers, dialog fields and file handling. | Keyboard range edits, formula dependency refresh, undo and redo, file exchange, color and format menus, read-only state, conflicts, restored cell patches, lost acknowledgement, mobile share and error handling. |
| `/calendar` and `/calendar/event` | [Calendar](office-calendar.md) records the FullCalendar scheduling surface and Omni date, time, person and option controls. | Four displays, drag and resize, selection, clear, keyboard dismissal and focus, unavailable times, guest responses, time zones, narrow creation, reload and a targeted assistant update. |
| Shared consumers | SemanticControl forwards placeholder metadata. The shadcn dialog adapter allows an inner listbox to consume Escape before the enclosing form. | Rechecked recruiting workflows including the Application picker, archived reasons, department and channel trees, interview scheduling, interview feedback, assessment, resume evaluation, offer and people selection. Updated the old Archive entry point and port-specific assistant test routes. |

Run `20261224T154908Z-7d8d4dfe` contains 35 selected cases, 767 assertions and the screenshots for the integrated build. Of these, 14 cases and 334 assertions are office-specific. Selected GUI cases use a controlled assistant WebSocket for deterministic page requests while exercising real browser controllers, HTTP, event sockets and PostgreSQL. Additional local checks used the installed signed runtime for actual Page calls and a real Codex turn for assisted group posting and history reopening. A separate local permission test restricted both the Messages page and API subtree, verified a filtered launcher, blocked links, file and send requests, then restored the grants. These are local workflow results.

Run `20261224T170659Z-4ab656f8` passed 17 office cases and 365 assertions. The Sheets menu and range link use the shared shadcn command controls. Verification included keyboard jumps, initial formula errors, live selection sharing, loss of editing rights and the 390 px layout. The assistant context badge is read-only text. Independent local checks used the signed client with live Codex turns to edit a document, update a formula and change a calendar location. A second browser confirmed bidirectional range visibility and movement between worksheets.

Run `20261224T181443Z-1644ae01` passed 19 office cases and 381 assertions. The [deferred screen](../frontend/src/lib/screen.tsx) reuses the shadcn Button for recovery. At 390 px the test interrupted a Docs module download, checked the switcher, clicked Retry and returned to Messages within the same browser document. It observed no requests for recruitment records. A second case held the formula engine download while a human edit was saved and an Agent action expired. Run `20261224T181558Z-a43a4801` separately checked the application menu and department controls with 83 assertions across two cases.

Run `20261224T184132Z-c330e58f` passed 20 office cases and 395 assertions with the production frontend artifact and an optimized local server. The additional case verified live updates to a group in Chrome during concurrent writes to all four products. The [release record](../packaging/verification/enterprise-workspace-2026-12-24.json) separates those local results from the public browser checks.

### Message timestamps on 2026-12-25

The existing message action strip shows the native time and read details on hover, keyboard focus or touch. The sender's successful delivery has no label or check in either the pending row or history. Failure and retry, reactions, copy feedback and assistant links keep their existing controls. The inventory removes the successful check icon from PendingMessage. An isolated direct chat with a mock contact verified incoming, outgoing and grouped messages, identical bubble positions on hover and mouseout, reload and tap dismissal at 390 px.

### Immediate document input and message delivery on 2026-12-25

The installed Omni renderer provides search text, filters, member selection and message edits. Its field catalog has no collaborative editor handoff, native emoji catalog, image lightbox or pointer context menu. No mother component was modified.

| Surface | Source and checks |
| --- | --- |
| [New document](../frontend/src/features/docs/FirstPage.tsx) | Shared shadcn Textarea, Button and the library form's text value until Tiptap takes over. Verified native caret, literal markup, composition, mobile loss and retry, restored selection and persisted text. |
| [Conversation](../frontend/src/features/messages/Conversation.tsx) | Existing shadcn Textarea and Button, authenticated attachment Input and Dialog, Base UI ContextMenu with shared menu items, Popover and lazy emoji-picker-react with native emoji. Tested Escape, keyboard edit, tap and swipe, cursor insertion, photo preview and independent drafts on a phone and desktop. |
| [Inbox](../frontend/src/features/messages/Inbox.tsx) and [chat search](../frontend/src/features/messages/FindInChat.tsx) | Omni search and the existing account source. Keyboard selection, menu pin and mute without opening, failed search while sending and Page state were checked against real HTTP. |

The Textarea primitive remains unchanged for the assistant fallback. The shared Page form queues only manual chat sends. Agent actions still await a server receipt. Run `20261225T065858Z-6a0d068c` ended with 105 passing assertions across five office cases.

### Selection, formula entry and office navigation on 2026-12-25

The [final release check](../packaging/verification/enterprise-editors-2026-12-25.json) ran all 24 office cases on the production web artifact. Run `20261225T023054Z-8f20e78c` passed 479 assertions in its first round. Public Chrome measurements on 1440 px and 390 px viewports put the action and composer 9 CSS pixels from the selected passage. The phone test also covered a selection taller than the viewport and a focused draft during scrolling. The name box passed 100 rapid jumps between A1 and AMJ100000 on the public site. The calendar grid revealed an off-hours occurrence in the viewer's zone and preserved manual navigation while editing.

The bundled Omni sources, their Builder page controls, and the existing shadcn adapters were checked first. The standalone omni-builder package was unavailable on this host. All controls below use the same page state and permissions for the browser and assistant.

| Surface | Control source and reason | Observed behavior |
| --- | --- | --- |
| App switcher and Docs library | [Workspace](../frontend/src/features/workspace/Applications.tsx) uses the shared launcher. [Library](../frontend/src/features/docs/Library.tsx) uses SemanticControl for tabs, kind and search. Buttons are shadcn. | One grouped launcher in the upper left, type and title filters, empty results, scope and archive restoration. Both blank file buttons move focus into the new editor. Legacy spreadsheet links remain usable. |
| Document selection | [Editor](../frontend/src/features/docs/Document.tsx) uses Tiptap BubbleMenu to track a ProseMirror selection and the existing semantic textarea. [Annotations](../frontend/src/features/docs/annotations.ts) uses Yjs relative positions and ProseMirror decorations, which support concurrent edits without changing saved content. | Mouse, touch and keyboard entry, empty submit disabled, Escape with draft, switching between identical words, posting, following the highlighted text and the quote, resolving, reopening and a collaborator deleting the text. The 390 px panel closes when returning to the mark. |
| Spreadsheet | [Formula editor](../frontend/src/features/sheets/FormulaEditor.tsx) uses Base UI Combobox and Popover for filtered options, a shadcn button and react-data-grid's virtualized cells. The Omni record chooser has no formula caret or range mode. | Keyboard search, complete list, invalid name and preview, single and multi-cell clicks, absolute addresses, dragging past the viewport, changing worksheets, touch, cancellation, and single-write persistence. |
| Calendar | [FullCalendar](../frontend/src/features/calendar/Calendar.tsx) supplies date clicks, range selection, drag and resize. The form retains its registered date, time, person and option controls. | Hover, click and drag on the week canvas, change a draft range without losing its title, move an event, keyboard cancellation, narrow creation and server read-back. |
| Messages | [Conversation](../frontend/src/features/messages/Conversation.tsx) reuses the existing composer and message list. Buttons, dialog and member menus use the shadcn adapters. | Compare private test identities side by side, switch at phone width, quote and send in each direction, check account restrictions and close comparison. |

Trace Run `20261225T002917Z-ecc20c7e` ended with 24 passing office cases and 469 assertions across eight rounds. The GUI and integration cases use real HTTP and PostgreSQL with controlled assistant requests. Separate local Chrome sessions used the signed daemon and live model turns to post a comment on the current selection, set a formula at the selected address, change the active booking draft and send replies under both identities in a private test group. The origin link reopened the corresponding conversation. These checks used isolated accounts.

### Message search, groups and Docs navigation · 2026-12-26

| Surface | Controls and reason | Verification |
| --- | --- | --- |
| [Contact search](../frontend/src/features/messages/Inbox.tsx) | The shared SemanticControl search field drives the inbox query. The results are links to messages or conversations and shadcn Buttons for people. The same PersonAvatar renders a profile image or initials. The three non-login test contacts have bundled portraits. | Username, name, pinyin, initials, duplicate display names, unavailable images, Enter, opening a contact again without another create and navigation to the matched message. |
| [Group selection](../frontend/src/features/messages/GroupDialog.tsx) | The shared generic people picker has no persistent side-by-side selection review. The installed Base UI dialog adapter hosts a searchable roster of Omni Checkboxes, PersonAvatar and shadcn buttons. The right pane and mobile strip render the same member IDs. Group name and search reuse SemanticControl. | Empty results, disabled submit, selection with Enter and Space, removal on either side, Escape in the query and the dialog, focus return, account isolation, mobile width and saved membership. |
| [Documents](../frontend/src/features/docs/Library.tsx) | Existing links and controls keep their page contracts. The entry response and navigation requests change how they receive data. | Verified page access while the editor read was in flight, private navigation, title escaping, browser history, member isolation, first input, inline comments, reload and interrupted-save recovery. |

The focused review used Run 20261226T041923Z-f3ff5d07 round 4, Run 20261226T044736Z-faebad54 round 3 and Run 20261226T044250Z-37991ab8 round 2. Account and document fixtures were isolated from user data.

The Docs navigation review also covered the HTML response before any external scripts or styles load. It contains plain file links or a bounded text excerpt from the same authenticated read. Rich editing, search and creation continue to use the React controls. Run 20261226T044250Z-37991ab8 round 4 verified actual paint with the assets held, a working link, keyboard focus handoff, removal of the read-only copy and access isolation.

## Inline object references · 2026-12-26

| Surface | Component decision | Interaction checks |
| --- | --- | --- |
| [Assistant input](../frontend/src/components/assistant-ui/structured-prompt.tsx) | Keep the existing Tiptap editor and assistant-ui composer. An inline atom carries a typed reference. Its remove control has an accessible name. | Keyboard selection from the catalog, cursor order, repeated mentions, emoji before a reference, removal, Enter, ordinary pasted links and history rendering. |
| [Message actions](../frontend/src/features/messages/MessageRow.tsx) and [conversation](../frontend/src/features/messages/Conversation.tsx) | Reuse the message menu and composer entry. The selected range supplies the scope, including fragments across message boundaries. | Verified a partial selection, two fragments, references from different chats, no prompt template, and warm switches without history reads. Checked group controls at phone width. |
| [Object scope](../frontend/src/features/chat/object-context.tsx) | Business components provide object identities. The same editor and serialization handle Docs, sheets, calendar occurrences, candidates, applications, jobs and people. | Browser checks used isolated records. A stale selection and a simulated access loss kept the draft without sending. A retry sent once. |

[Verification record](../packaging/verification/semantic-objects-2026-12-26.json) separates live service checks with a controlled assistant connection from the two local runtime checks using Codex App Server.

### 2026-12-26 · Cross-app references and message selection

| Shared control and consumers | Choice | Browser evidence |
| --- | --- | --- |
| [SemanticMentionPicker](../frontend/src/components/assistant-ui/semantic-mention.tsx) in the shared Tiptap assistant composer | The bundled Omni field controls cover form values. Inserting a typed atom into a text selection needs an editor anchor, server-filtered results and focus restoration. Reuse the installed Base UI Popover and Combobox, shadcn Button and workspace PersonAvatar. | From /messages/:id, used @ with Docs, Messages, Calendar, People and Assets. Confirmed mixed result ordering, keyboard selection, empty results, clear, Backspace, Escape, focus return and repeated insertions. Simulated a failed search and retried without losing chips. |
| [MessageRow](../frontend/src/features/messages/MessageRow.tsx) and [Conversation](../frontend/src/features/messages/Conversation.tsx) | The installed Omni Checkbox represents one selection. Existing dropdown, context menu and button controls expose the same selection and quote actions. | Verified the empty disabled action, non-adjacent rows, Shift range, cancel, Escape, single message, whole chat and IM draft preservation. At 390×844, verified the menu, selection, Docs picker and mixed draft. |
| Shared object editor and history | Current-page actions and search hits use the same object node and authenticated resolver. | Real isolated service checks covered Docs passages, Sheet cells, a calendar occurrence, candidate, job, application and person. Production at 1320×806 resolved eight references in one request, with all eight restored by history replay. Local Codex App Server verified both runtime paths with a controlled model endpoint. |

[Verification record](../packaging/verification/office-references-2026-12-26.json) and [reproducible regression](../regression_test/cases/office/message-references.mjs).

## Assistant history and rejected sends · 2026-12-27

| Surface | Existing component and scope | Checks |
| --- | --- | --- |
| Messages → Assistant → Conversations, shared by the workspace | [CodexChat](../frontend/src/features/chat/CodexChat.jsx) uses the existing assistant-ui ThreadList, Collapsible and shadcn Button. The native runtime owns history. Selection, retry and send acknowledgment belong to this adapter. | Chrome on desktop and at 390 px. Select by mouse or keyboard, dismiss with Escape, restore focus, distinguish a delayed list from a missing session, recover list and history failures. A real Codex session answered twice across a full reload. Switching back from New chat left both replies visible. |
| Assistant composer and image preview | [StructuredPromptInput](../frontend/src/components/assistant-ui/structured-prompt.tsx), assistant-ui composer and [useAttachmentSrc](../frontend/src/hooks/use-attachment-src.js). Reuse prepared image content after a rejected turn. | Trace run 20261227T043800Z-9cba1e05, round 20261227T045743Z-270e41e3. The real Messages API resolved an isolated reference. Controlled daemon frames exercised both forms of rejection, thread creation followed by turn rejection, explicit retry and reconnect without replay. Image decoding passed at five checkpoints. The 25 history checks and 16 cross-app reference checks passed. |

## Inspecting a reference in the composer and in history · 2026-12-27

The shared [reference inspector](../frontend/src/features/chat/ReferenceInspector.tsx) is used by the structured prompt and the assistant-ui user turn. The installed Omni controls do not provide a read-only snapshot inspector. Both entry points use the installed shadcn Button, Dialog and Table and Base UI Collapsible. The dialog lives outside the editor. The same authenticated resolver checks drafts and sends. History reads only the original inline object or the matching native context on demand.

- Messages, desktop and 390 px. Reviewed Trace run `20261227T081303Z-9519cddb`, round `20261227T081757Z-0a153721`. The [inspector case](../regression_test/cases/chat/reference-inspector.mjs) verified group excerpts, partial cells, selection after preview, retry, computed values and formulas, keyboard and Escape, a saved edit and replay without a fresh object request. All 13 checks passed, alongside 25 history checks and 16 mixed-reference checks. The case supplies controlled daemon responses.
- With a real local Codex App Server and model, two consecutive references to a workbook across an edit returned different values. A reload restored the matching original data for both. A controlled model additionally verified identical consecutive references, a 10,000-cell workbook with a 32-message conversation and an image, and two independent API continuations without navigation.

## Inline object references in Messages and Docs

The shared [object search](../frontend/src/components/assistant-ui/semantic-mention.tsx) already provides authorized search, categories and keyboard navigation. Omni's single-value user and company fields lack an inline, mixed-object value. Human composers reuse that Base UI combobox and popover, the existing shadcn textarea and dialog, and the existing Tiptap editor with an [inline atom](../frontend/src/components/office-references/node.ts). Plain messages load the editor only on demand. A single visible body and ordered Unicode spans reach readers and the Agent projection. The document editor tracks the insertion through Yjs.

- Trace Run `20261227T145038Z-cba8df59`, round 5. All 13 selected cases passed, including [inline references](../regression_test/cases/office/inline-references.mjs), interrupted saves, reload, recipient authorization, concurrent insertion, narrow comments and assistant references.
- Real API, desktop and 390 px. Exercised blank and no-match queries, denied access, interrupted search and preview with Retry, Escape and focus return, email text, fast keyboard selection followed immediately by typing, undo/redo, paste, editing and sending. Checked object previews for conversations, messages, documents, workbooks, people, events, candidates, jobs, applications and catalog assets. Opening a source document navigated only after Open.

## Agent App directory, header and sharing

[Agent Apps](../frontend/src/features/pages/AgentApps.tsx) uses the existing Omni checkbox for choosing Page, Skill and Local data & jobs. The Omni record selectors do not implement a component preview with tabs or an installation instruction. The [header actions](../frontend/src/features/pages/AppActions.tsx) reuse the project's Base UI and shadcn dialogs, buttons, tabs and text area. The directory's search, pagination, observed entries and selected app use the same page parameter contract for users and agents.

- Trace run `20261227T161019Z-8695c97a` passed the [directory case](../regression_test/cases/pages/custom-pages.mjs). Browser checks at 390 and 1410 px with the live API exercised search, empty results, disabled creation, a component-only draft, package, local and source previews, copy, revocation, legacy Page links and another user's installation. A simulated 409 on the first share displayed a recoverable error. Retrying created an instruction against the real API. Checked Space, arrow keys, Enter, Escape, focus return and local status refresh.
- With two isolated accounts, built and installed all seven nonempty component combinations. Checked a stopped worker, a running worker, recipient privileges, repeat installation, checksum failure and rollback. Through the real page connection, human input followed by an Agent update changed the same result and preserved the assistant hash. Reload restored the latest input. Verified directory search by the same path.

Generated Agent App tables reuse the connector’s AutoObject and AutoTable for search, paging and results, with the existing SDK Button for refresh. They preserve the published Page schema and a single accept/provide state for people and agents. The shared SDK already supplies these controls and their source manifest. No new component copies are required. The local channel changes transport only. The device preview and sharing flow reuse the existing app dialogs and tabs.

## Reference details and calendar availability · 2026-12-28

The installed Omni source guide was unavailable. The checked-in [Omni field controls](../frontend/src/components/omni/field-controls.tsx) and [source manifest](../frontend/src/components/omni/source.json) include a suitable CheckboxGroup. The draft inspector uses it for optional metadata. The selection lives on the original mention, and sent references use the saved reading without editable controls. A profile uses the existing Button and Office preview dialog. The existing shared searchable object picker retains person avatars and individual events. Availability uses a read-only description list because each row reports a date and its busy periods. There is no date picker or calendar grid to edit.

Browser run `20261228T120802Z-872d75c5` passed 64 assertions across five cases with the migrated API and isolated accounts.

- [Calendar reference](../regression_test/cases/chat/calendar-reference.mjs) exercised profile preview, 503 retry, Escape and focus return, 390 px layout, handoff to a closed assistant, keyboard selection, private events and both permitted and hidden event results.
- [Details](../regression_test/cases/chat/reference-details.mjs) and [history](../regression_test/cases/chat/reference-inspector.mjs) covered toggling optional fields independently, Space, Escape, failed reads, narrow layout, exact send text and historical snapshots. Assistant frames in these cases are controlled. A separate native test used an actual Codex App Server with a local model fixture, checking the received additionalContext, live tool events, compact and expanded readings and reopened history.
- [Inline references](../regression_test/cases/office/inline-references.mjs) saved calendar addresses in a message edit and a collaboratively edited document, verified persisted references under the recipient account, reloaded the document and opened its calendar on a narrow screen. [Message selections](../regression_test/cases/office/message-references.mjs) verified one ordered batch, display values and literal inputs without adding formulas or send times to the default text.

## Task list files in Docs

The installed Omni guide was unavailable. Reviewed the [source manifest](../frontend/src/components/omni/source.json), AutoInput, field-controls, directory source and the host field adapter. [Cell editors](../frontend/src/features/task-lists/Cells.tsx) use Omni for text, numeric, checkbox and calendar values. [Settings](../frontend/src/features/task-lists/Dialogs.tsx) use Omni for field names, types, sharing, roles and option names. The Omni ID-only account selector cannot preserve mixed member and agent values, and its string enum presentation does not render colored multi-value choices. Base UI Combobox handles typed identities. The installed shadcn Select handles colored single and multiple choices. The shadcn input handles file selection and option color. Table, popovers, menus and dialogs use installed primitives with the host portal. The controls use the same page form, revision, operations and task value model as the Agent.

- [Browser regression](../regression_test/cases/office/tasks/lists.mjs) ran against the real API with isolated accounts. Run `20261228T142128Z-8aa04b30`, round 2 passed 13 assertions after fixing the test shell's local PostgreSQL library path. Reviewed the collision draft, concurrent updates, rejected schema edits, access loss, archive, tombstone and cleanup.
- Chrome desktop verified all seven types, consecutive multi-select changes, a custom option color, field edits, date selection, identity search and assignment, direct boolean changes, required and invalid values, cancel, keyboard save, Escape and focus return. Reloaded the saved values and compared them to the Agent read. Tested status filtering, grouping, numeric text ordering, empty search, sharing, a viewer's open page after revocation, import failure, a Colab round trip, export, archive and restore.
- At 390 px checked the compact file toolbar, scrolling grid, read-only state, field menu, calendar and identity picker. Rechecked the field menu after moving the clipping boundary. Verified an embedded preview updated after an authorized write and survived reload. The local Codex App Server received a synthetic task reference, streamed its exact note and restored the turn from native history after reload.

### In-cell editing on `/tasks/:id`

[Task cells](../frontend/src/features/task-lists/Cells.tsx) retain the shared Omni text, number and date components. The task grid and the required-field creation dialog both consume them. The grid commits changed text and numbers on blur, while the creation dialog collects fields until the row is submitted. Selecting a calendar day commits it directly. The person picker and choice controls keep their existing typed selection protocols.

Chrome against the isolated API verified focus, no-op blur, Escape, Tab, Enter, Shift+Enter, Chinese composition, clearing, required-field validation and correction, a delayed response during the next edit, two consecutive saves, and reloading the values. At 390 px verified text, numeric zero, calendar clear and Today, and disabled viewer controls. Also exercised the required-field creation dialog, choice and person selection, checkbox, multi-select and the page Agent read. [Task regression](../regression_test/cases/office/tasks/lists.mjs) run `20261229T002742Z-1cece6cb` passed 15 assertions, including a concurrent edit rejected on blur with the draft retained.

Chrome reached the production host at `120.26.91.121:443` with TLS 1.3 and the public DNS answer for `recruitment.zhiyuanwangluo.online`. Release `inline-b234942c72` served `index-DeNS2I9H.js`. A temporary account verified the grid contained the focused textarea without a separate popover, Save or Cancel. Tab saved the task name, Escape sent no request, and clicking blank space persisted the notes. Two consecutive changes and a 390 px edit survived reload. The single-task reading and the link from Docs showed the new value. The hiring queue still opened separately. Verified cleanup left no fixture account, session or files.

## Orca provider selection

The assistant reuses the existing Omni Select in the composer and connection state.
The daemon's advertised agents determine which options are enabled. The existing
provider and thread URL state also drives local session previews in Docs.
Dev Suite Run `20261229T022205Z-c01c377f`, round 2, exercised Escape and focus
return, keyboard selection, busy disablement, image attachment, live tool output,
reload, continuation, cancellation and narrow-screen switching back to Codex.
Separate browser checks exercised a missing thread and restoring a dormant session
after restarting both local processes.

Release `orca-cfdf728729` and local runtime 0.2.31 passed the same 23 checks
in Chrome against the production API as round 4 of that run. The Codex path
also returned the image colors and a live tool result and restored both on
reload. Isolated Messages verification wrote to a test-only conversation,
reloaded its Orca attribution, followed the original session link in a new
tab and confirmed the correct thread and private channel. The production
acceptance identity was revoked after verification.
