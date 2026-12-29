# Sheets

## Workbooks and collaboration

Open **Docs** at `/docs` and choose **New spreadsheet** to start typing in A1 immediately. Name the file later by clicking its title. Choose Team budget, Project tracker or Hiring plan for initial data, or import an XLSX, CSV or TSV file. Documents and spreadsheets share one searchable library and owner archive. Use **Share** to grant someone viewer or editor access to the whole workbook. **Copy workbook link** includes the active worksheet ID and range and excludes drafts and the assistant thread. Sharing that link does not change permissions.

Editors see each other's active ranges. Open **Active editors** and choose a person to jump to their selection, including on another worksheet. Each account has a single active position in the workbook. Moving the selection in a second tab transfers that position. Viewers cannot see or publish these positions. Only saved changes affect workbook revisions.

An editor can change cells, titles and worksheets. Only the owner can manage access or move a workbook to trash. A viewer can read, copy and export. A removed workbook is visible only in its owner's **Archive**. Restoring it reinstates the previous sharing list. Every API request is checked against the authenticated account and workbook membership. An unrelated account receives the same missing-workbook response as for an unknown ID.

Use the name box beside the formula bar to jump to a cell or a range such as `B2:E12`. Drag to select, or extend a selection with Shift and the arrow keys. Type to replace the active value, double-click to edit, use Tab or Enter to commit, or Escape to cancel. The formula bar shows the raw input. Start a formula with `=` and prefix literal text with an apostrophe. Fill down and in-grid copy adjust relative references. A pasted rectangle commits as one change. Sorting uses the first selected column, so exclude the header. Find searches both inputs and calculated displays.

Formatting includes text decoration, colors, alignment, currency, percent, numbers and dates. Column widths and the frozen first column are local view settings. Undo and redo apply to the current editing session. Sheets checks the saved values before undoing an edit that a collaborator might have changed. Renaming a worksheet updates direct references, including quoted names. A worksheet referenced directly from another worksheet cannot be deleted. Text used by indirect references is not rewritten.

### Composing a formula

1. Type `=` in a cell or in the formula bar. Type `su` to see suggestions ranked by name and keyword. Choose with the mouse, or use Up, Down and Tab or Enter. Escape closes the suggestions first.
2. **ƒx** or Ctrl+Space opens the searchable list of implemented functions. It shows categories, argument names and a short description. During entry the active argument is emphasized and unknown or unsupported names are flagged immediately.
3. Click a cell, drag a range or use arrow keys and Shift. Enter an operator or comma to add another reference. F4 cycles through absolute, row-only, column-only and relative forms. Choose another worksheet while pointing to reference cells on that sheet. The original target stays in the formula bar.
4. Review the highlighted references. Press Enter to commit the edit, or Escape to cancel. A trailing open call such as `=SUM(B2:B5` gains its closing parenthesis on commit. Formula previews and reference picking never submit an edit.

The [catalog generator](../frontend/scripts/sheet-functions.mjs) uses the [IronCalc 0.9.1 registry](https://github.com/ironcalc/IronCalc/tree/v0.9.1), verified source blobs and the installed WASM model. Regenerate with `node frontend/scripts/sheet-functions.mjs /path/to/IronCalc`. The catalog offers 493 functions recognized by this version. Four FORECAST.ETS variants report `#N/IMPL!` and are excluded. A recognized name does not guarantee every Excel argument combination or file feature is supported.

The browser computes insertion positions immediately. The existing worker supplies formula completion and previews. It evaluates bounded scalar previews on a separate model with up to 2,000 populated cells, 250 formulas and 512 KiB of serialized state. Complex operations, large ranges and longer expressions skip speculative evaluation. The editor still provides local search, reference selection and syntax hints. Committed changes use the regular dependency calculation.

## Agent access

The two page assets come from [schema.ts](../frontend/src/features/sheets/schema.ts) and both use `main`. The open workbook's selection, drafts, calculated cells and operation receipts come from [the shared controller](../frontend/src/features/sheets/use-workbook.ts). The Agent uses the same validation, editor and access checks as the signed-in person.

| Page asset | Route | Operations |
| --- | --- | --- |
| `recruitment/sheets/list` | `/sheets` | Compatibility entry for Docs. Set `search`, `scope`, `kind` and `offset`. Use `create` for a workbook, or `createDocument` for text. New integrations can use `recruitment/docs/list` and `createSpreadsheet`. |
| `recruitment/sheets/workbook` | `/sheets/:id` | Select a sheet and range. Inspect inputs, calculated displays, styles, array spill flags and sync status. Change cells and manage the workbook. |

To inspect a selection, read `get_state` or apply `{"range":"C2:C6"}`. Use the stable `tabId` from `state.sheets` when switching worksheets. The returned cells include blanks and use row order. When `truncated` is true, inspect smaller rectangles of at most 1,000 cells.

A draft such as `{"range":"D6","input":"=B6-C6"}` changes the visible formula bar. Use `{"action":"save"}` to commit it, or send the draft and action together. Inspect the receipt and then read the calculated selection. For multiple rows, use a tab-separated paste.

```json
{
  "range": "A1",
  "pasteText": "Item\tQty\tCost\tTotal\nSeats\t6\t25\t=B2*C2",
  "action": "paste"
}
```

Other actions include `clear`, `fill`, `style`, `sortAscending`, `sortDescending`, `rename`, `addTab`, `renameTab`, `deleteTab`, `share` and `archive`. For instance, apply `{"range":"C2:D2","format":"currency","action":"style"}` and inspect the visible result. A pending or conflicting value remains unconfirmed until a successful save.

The eight [API assets](../semantic-assets/recruitment/api/sheets) expose library queries, creation, snapshots, bounded range reads, cell changes, structure, access and editor presence. API reads expose sparse inputs and styles. The live page provides calculated displays. Direct content writes include a fresh `mutationId` and the last observed `expectedRevision`, except that creation only needs the ID. A cell patch can include input, style or both. Omit an unchanged field, send an empty string to clear input, or send an empty style object to clear formatting.

## Storage, synchronization and calculation

- [PostgreSQL](../server/migrations/0039_sheets.sql) stores workbook metadata, stable tab IDs, members, sparse cells, revisions and operation receipts. Snapshot reads use repeatable read. Mutations lock the workbook, recheck access, apply the batch and record the receipt in the same transaction. Replaying a request with an identical operation ID and body returns its original result.
- Changes to separate cells can merge despite concurrent edits. A conflicting cell rejects the entire batch. Structural changes and sharing require the exact current revision. A clear leaves a revision marker for the 512-revision synchronization window. Older cursors and oversized change sets receive full snapshots.
- PostgreSQL notifies affected accounts at commit. The shared event socket tells clients which workbook to reread. A reconnect reconciles the latest accessible snapshot. The browser stages cell edits in an ordered queue and protects pending work during navigation. After a lost response, retries use the original mutation ID. **Review changes** compares the pending and saved cells before either version is accepted. A second race can trigger another review. Cell patches are journaled in IndexedDB before transmission. An authenticated reopen on the same device compares an abandoned batch with the saved workbook. Matching values retire the batch without replay. Other changes require explicit review. Web Locks prevent a second tab from claiming a live writer when available. Retry receipts and pending rows are scoped to the responsible account. Formatting-only changes preserve concurrent input. Recovery does not cover keystrokes that have not entered the queue, structural changes, a disabled storage API or removal of browser data.
- Selection updates go to the editor-only presence endpoint. They contain a client ID and coordinates. The client coalesces movement, refreshes positions on notifications and sends heartbeats while visible. Positions are kept in an unlogged table and expire after 25 seconds without a refresh. A role change removes access. Active editor names and ranges are also available to the active Page controller.
- The installed `react-data-grid` virtualizes rows and columns. `@ironcalc/wasm-xlsx` 0.9.1 runs in a dedicated worker for formula evaluation, dependencies, array results, reference translation and XLSX import and export. The worker updates the changed inputs, recalculates, and sends explicitly changed cells and changed dependents. The worker starts while the snapshot loads. Pending formulas show an ellipsis in the grid and cannot be copied as computed results. A failed or slow calculation can be retried from the original inputs. Locale and time zone are English and UTC. Volatile results can differ between sessions.

IronCalc infers an automatic number format at the moment a formula is entered. The [worker's formatting index](../frontend/src/features/sheets/formats.ts) orders source cells before dependent formulas even when a snapshot arrives out of order. It tracks explicit references and the upper-left cell of a range, including references to another worksheet. A format change refreshes linked automatic formats. Explicit formats remain under the editor's control. This derived index stays in the worker and performs no additional server writes.

### Reading saved values from an agent

[Semantic references](./semantics-objects.md#21-从-messages-读取工作簿) check access and the requested revision in a repeatable-read transaction. A small range reads its own cells from PostgreSQL. For a worksheet or workbook, the API computes per-tab counts and bounds and reads at most 100 populated cells per page. Responses retain the byte budget and signed, revision-specific continuation.

[The range reader](../server/src/sheets/reference/sparse.rs) caches formatted displays and errors in `sheet_reference_values`. Each row belongs to one source coordinate and records its calculation revision and engine version. The cache is private to the reader. It stores no grants or edits. A concurrent write causes the cache publish to skip that revision. Bump `ENGINE` in [the DAO](../server/src/sheets/dao/reference.rs) when formatting, evaluation or dependency semantics change.

On first use, the [planner](../server/src/sheets/calculator/plan.rs) parses possible formulas with IronCalc in the isolated worker. A fully populated range of up to 100 literals can skip this step. On later revisions the reader updates the address graph from edited cells, including clears. It checks the transitive references of requested results, including blank addresses and references across tabs. It evaluates stale targets and their input ranges together on demand. After a structure change or expiry of the 512-revision tombstone window it drops the old plan and disregards old results.

Dynamic addresses, volatile functions, possible array spills and dependencies beyond the planning limits use the bounded whole-workbook worker. If calculation fails the API marks the result `unavailable` and serves saved inputs. The editor's calculation worker and the write path are unchanged.

## Controls and compatibility

The original installed Omni builder skill was unavailable during implementation. The repository's copied Omni controls, source manifest and recruitment builder guidance supplied the component contracts. The library, creator, editing fields and sharing use the host `SemanticControl` adapter, Omni AutoInput, person picker, select and tabs. Worksheet tabs use Omni navigation. The existing shadcn buttons, menu, dialog and input adapters handle commands, focus, the jump box, local find and file selection. The business cell draft is shared by the inline Omni editor and formula bar. A two-axis virtual spreadsheet grid and formula engine are outside the generic form controls.

| Boundary | Current behavior |
| --- | --- |
| Workbook | 32 worksheets, 100 collaborators, 100,000 populated or formatted cells, 16 MiB of raw input |
| Worksheet | A1 through AMJ100000, up to 32,767 characters per input |
| Single edit or API range | 10,000 cells, up to 4 MiB per edit request |
| File import | 8 MiB source file and 20 MiB creation request. Unhide all worksheets before importing. |
| Interchange | XLSX carries supported formulas, data and basic styles. CSV exports displayed values. CSV and TSV imports keep formula-like text literal. |
| Outside current coverage | Complete Excel function compatibility, charts, pivots, merged layouts, macros, external workbook links and round-tripping every source format. Opening a workbook still requires a connection. |

## Worker deadlines

The initial WASM download and compilation have their own 180-second deadline. The worker processes one job at a time. Each job has 15 seconds once it starts, or 45 seconds for an import. Queued work does not spend that budget. A pending result appears as an ellipsis in the grid and an empty display value in the Agent observation. The formula bar retains the input. A separate browser check held the real module for 17.65 seconds, saved a human edit during the delay and verified the resulting formula after release and reload.

## Verification

Run `cargo test --locked -p ats-server sheets::` in the repository root and `npx --no-install tsx --test scripts/sheets.test.ts` in `frontend`. The checks use the real WASM module. Browser and API regressions require disposable accounts, a loopback server and an isolated ATS database. Select the `office/sheets` module in the project's Agent Dev Suite configuration.

Local run `20261224T181443Z-1644ae01` passed all nine spreadsheet cases within the office suite.

| Case | Checks |
| --- | --- |
| `ats.office.sheets.api` | Four identities, retries, disjoint and conflicting edits, rejected batch rollback, cleared cells, direct formula references, revocation and trash |
| `ats.office.sheets.controls` | Viewer restrictions, live promotion and revocation, keyboard menu activation, worksheet validation, formatting and reload, CSV export and phone import error |
| `ats.office.sheets.formulas` | Live suggestions, click and drag picking, cross-sheet references, F4, cancellation, raw writes and reload |
| `ats.office.sheets.gui` | Desktop and 390 px layouts, range copy and paste, keyboard editing, formula fill, undo and redo, Agent drafts and writes, live peer edits, both conflict choices, lost responses, XLSX round-trip and restore |
| `ats.office.sheets.recovery` | Interrupted tab, account isolation, review, discard, field preservation and lost acknowledgement |
| `ats.office.sheets.concurrency` | Sequential writes with and without 24 editors sending cursor updates, receipt checks and revocation |
| `ats.office.sheets.links` | Range links, failed calculation recovery, pending result protection, mobile opening and Agent selection |
| `ats.office.sheets.presence` | Role, expiry, two-tab ownership, selection sharing, cross-sheet jump, keyboard and narrow screens |
| `ats.office.sheets.scale` | 90,000 inputs and 10,000 formulas, bounded rendered grid, single-cell delta, capacity rollback and jump to the 10,000th calculated row |
| `ats.office.sheets.startup` | Hold the real WASM download past 15 seconds, preserve a concurrent human edit, expire a waiting Agent write, then explicitly retry and reload |

The GUI case isolates the assistant WebSocket transport and sends page invocations through the real mounted bridge. It exercises the actual calculation worker, authenticated API, database and live peer notifications. This test does not exercise model planning or the external Codex service.

In the scale case the local test runner measured 1,328 ms from navigation through the first visible calculated total, 42 ms from submitting a cell through save and recalculation, 3 ms to read the single-cell delta and 23 ms to jump to the last populated row. These are single-run observations including runner overhead. Production latency and concurrent-load capacity require separate measurements.

Run `20261224T184132Z-c330e58f` repeated the test with an optimized Rust server and the production frontend build on loopback. The same four measurements were 826 ms, 50 ms, 2.47 ms and 16 ms respectively. The [workspace tests](enterprise-workspace.md#verification-on-2026-12-24) also verified disjoint writes and a 16-way conflict on one cell while exercising the same shared service.
