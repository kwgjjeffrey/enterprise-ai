# Docs

Open **Docs** at `/docs`. **New document** opens a blank document with the caret ready. Type immediately and click the title to rename it. Meeting notes and Project brief open in one click. **New spreadsheet**, the spreadsheet templates and **Import spreadsheet** use the [spreadsheet editor](office-sheets.md) in this same library. Search matches titles and body text within your accessible library. The **Owned by me**, **Shared with me** and **Archive** tabs narrow the results. Select a file to open its stable `/docs/:id` or `/sheets/:id` address.

Select text to format it, attach a quoted comment, or use **Ask assistant** on the same page. The editor supports headings, lists, tasks, quotes, code, inline styles, links, tables, undo and redo. **Document options** includes text and HTML downloads, printing, a copyable link and the owner’s archive action. Open **Version history** to inspect an earlier title and text and restore that revision with its original formatting. Restoring appends a new revision.

### Organize the library

The left column stays with the library and both editors. On a phone, use **Open navigation** to see the tree. Choose **New folder** beside **Folders & files** or use the menu on a folder to add a child. Select a folder to browse its contents and use **+** to create a file there. Each row's menu offers the available filing actions. **Move file** can also return a shared file to your top level. Removing a folder returns its files to the top level. Move its subfolders first.

Folders are personal to the signed-in account, including when its Agent organizes them. They don't change ownership, sharing or file links. **All files** searches across folders. The first page of files loads with the tree. Use **Show more files** for additional pages.

### Preview another source in a document

Place the caret in a paragraph, choose **Insert block**, select a source type and search for the source. A sheet shows computed cells, a document shows an excerpt, and a conversation shows recent messages. Use the block header to refresh, open the original, collapse the preview or remove it. Removing a block leaves its source intact. Edit a spreadsheet or a conversation at its original location.

Each reader needs access to the original source. The saved block contains only the source type and ID. The editor resolves the preview for the current reader. Sharing a document never grants access to a source. For an **Agent session**, pick a session from the local assistant. After a reload, choose **Preview on this device**. The assistant must be connected and list the session on that device. Session text and titles stay out of the saved document. Collaborators can see the source type and ID.

### Open a link on a slow connection

When you open a direct link to your library, you can follow file links as soon as they appear. When you open a document, you may see its title and up to 2,400 characters of plain text while the editor loads. Formatting, comments and editing become available in the full view. The server checks access before returning the initial content. These signed-in responses use `Cache-Control: private, no-store`.

### Start typing while a blank document opens

Click **New document** and type in the body. While **Creating…** is visible you can enter plain text. The formatting bar appears when the authenticated collaborative editor is ready. **Saved** means the server has acknowledged the edits. A connection error keeps your text and offers **Retry**. If you leave during creation, use **Resume draft** in the same browser tab. A retry uses the same creation ID.

The body starts in the library form's text field. In parallel with the editor import, the client creates a private document. It then checks the exact page, reads the authorized Yjs snapshot and checks the local journal together. An in-memory ticket carries the result to that user and document once. Composition finishes before the editor takes over. A single transaction preserves literal text, line breaks and selection direction. A conflicting nonempty document leaves a recoverable draft. The tab copy expires once the journal or the server has the text.

### Comment on a selection

Select text, then click **Comment** beside the selection or press Ctrl/⌘+Alt+M. The composer opens below the passage or flips above near the bottom of the editor. The text stays highlighted while you write. If the selection spans more than one screen, the controls stay within the visible editor as you scroll. Type a note and use **Post comment** or Ctrl/⌘+Enter. The comments panel opens on the saved conversation. Use **Resolve comment** or **Reopen comment** there.

Escape or choosing a different passage keeps the unsent draft in this open editor. Reselect the quote or use **Resume draft** in Comments. **Cancel** discards the current inline draft. A navigation warning protects drafts, but reloading loses unsent text. Quotations store up to 1,000 characters of the reviewed text. Drafts distinguish identical text in different places.

Click highlighted words to open their comment. Click the quote in the panel to return to the passage. On a narrow screen the panel closes to reveal the text. Resolving the comment clears the highlight. Reopening brings it back if the text is still present. New comments use Yjs relative positions in the current document generation. If the text is deleted or replaced by a restored version, the original quote remains available without a jump to another copy of the same words.

## Access and identity

Creation is private. Sharing is by registered account. Copying a link grants no access. Owners can manage access and archive or reopen documents. Editors can modify content, restore versions and comment. Viewers can read the document, comments and version history. Archiving hides a document from collaborators until it is reopened. An owner can remove a collaborator without changing the document URL.

The browser and Agent use the signed-in identity. The server takes every actor from the authenticated session, including comment authors and presence names. It rechecks membership under the document write lock. Separate access and content revisions prevent a change to the sharing list from silently overriding a newer decision.

## Page and API contracts

| Asset | Use |
| --- | --- |
| `recruitment/docs/list` | Read mixed results, set `q`, `kind`, `scope` and `page`. Run `create` for text or `createSpreadsheet` for a workbook. Both accept an optional title. Use `fileId` to open or restore a visible result. |
| `recruitment/docs/document` | Inspect `document.text`, `document.synced`, headings, revision, members, selection, open comments and the loaded history panel. The located flag identifies active text ranges. Apply `replaceSelection`, `bold`, `heading`, `link`, `append`, `replaceText`, `rename`, `comment`, `share`, `restore`, `replace`, `archive` or `reopen`. |
| `recruitment/api/docs/*` | Eleven callable functions cover list, create, get, edit, merge, share, versions, comments, comment, resolve and presence. |

The library page exposes `folders` and each file's personal `folderId`. Use `createFolder` with `folderName` and an optional parent `folderId`. Use `renameFolder`, `moveFolder`, `removeFolder` or `moveFile` to reorganize. A move takes a `destination` folder ID or `root`. File moves require `fileId` and `fileKind`. The corresponding HTTP contracts are `recruitment/api/workspace/files` and `recruitment/api/workspace/folders`.

The document page accepts `insertBlock` with `blockKind` and `sourceId`. Read `document.blocks` again after any change. For `removeBlock` pass the block's current `position` as `blockPosition`, its `kind` as `blockKind`, and its `sourceId`. The editor checks all three before removing it. The server validates up to 100 preview blocks per document. Text projections use type markers such as `[Spreadsheet]`.

Read the current document before changing it. To update the selected passage, use the current document ID with the page action below.

```json
{"id":"<current document UUID>","action":"replaceSelection","text":"The owner will confirm the launch date on Friday."}
```

For API edits, read `get` with `id` to retrieve the semantic projection and revision. Pass that revision as `expectedRevision` to `edit`. An exact `replaceText` requires one unique match within a text run and preserves surrounding formatting. A full `replace` removes rich formatting. A 409 requires reviewing the new state. Use a fresh UUID for each creation, comment or Yjs batch and reuse it for retries of the same operation.

## Collaboration and recovery

Tiptap and ProseMirror render the Yjs XML fragment named `default`. Rust `yrs` validates and merges binary updates, using UTF-16 offsets for browser compatibility. PostgreSQL persists the snapshot, derived semantic text and history together. The office WebSocket sends change hints. Authenticated HTTP reads supply missing revisions or a fresh snapshot. Revisions divisible by 64 and all replacements and restores have checkpoints. Presence expires independently and never participates in content saves.

Pending local edits are journaled in IndexedDB by account, document and generation. **Saved** means the server acknowledged the edits. A disconnection while editing can be retried. Reopening requires authentication and a fresh snapshot. If storage is unavailable the editor warns you to keep the tab open. A restore or replacement changes generation, so stale offline edits cannot silently overwrite new content. Download text from the conflict banner before discarding, or reload and download the prior rich draft as JSON before dismissing it.

Current limits include 1 MiB of UTF-8 text, 8 MiB of serialized Yjs state, 25,000 XML nodes, 200 collaborators besides the owner, 50 documents or versions per page and up to 200 visible comments. Comments retain the selected quotation and revision. The editor tracks open comments with valid positions. Older quote-only entries remain readable. This release exports HTML and plain text. It provides no DOCX round-trip or embedded media storage.

## Component and verification record

The installed Omni Builder entry was unavailable in this checkout. The repository’s Omni sources and recruitment builder guidance were inspected. Search, tabs, text, template, access level and people selection use the existing SemanticControl, Omni AutoInput, Tabs and PersonSelect path. Paragraph styles use the existing Omni Radix Select. Shared shadcn/Base UI dialogs, buttons and popovers handle overlays and commands. The Tiptap editor and its Yjs binding provide structured document content, active selections and collaborative cursors, which the scalar form controls do not provide. Both human changes and page actions use the same controller and live editor.

Local verification on 2026-12-24 used the isolated enterprise environment. Trace run `20261224T144052Z-99a3fecd` passed both active cases under `office/docs`, including 32 explicit assertions. The GUI case deliberately fails two save requests with HTTP 503 to verify recovery across reload. It covers keyboard Escape and focus, empty states, rich marks and tables, quoted comments, sharing, an external editor update, narrow layout and version restoration. The API case exercises distinct accounts, concurrent and out-of-order Yjs updates, retries, rejected stale operations, Unicode edits, checkpoints, restore, access revocation and archive visibility. The cases remove their own fixtures.

Additional isolated Chrome sessions verified simultaneous edits from two authenticated accounts, remote cursors, a lost save response, offline edits during concurrent changes, stale generation isolation and both recovery download formats. At 390 × 844, the project brief selector, heading selector, keyboard people picker and viewer assignment were exercised. Desktop checks then removed that access, renamed the document, verified a missing-phrase error and successful retry, read back the exported HTML and reopened an archived document. The registered local daemon returned the selected passage and executed selection replacement, append, targeted edits and access changes against the live tab. All eleven semantic functions were exercised through its authorized function client. These checks exercised the actual application bridge without sending a prompt to an external model. Rust document tests, formatting, Clippy, TypeScript and the local production-mode frontend build passed. The [integrated verification record](enterprise-workspace.md#verification-on-2026-12-24) covers subsequent live Codex turns, 16 concurrent editors and the public deployment.
