# Task lists

Use **New task list** in Docs or open `/tasks`. The recruiting work queue has its own page at `/recruitment/tasks`. Old recruiting links with a task, status or type query retain their original query and chat fragment. The folder tree is personal and granting access to a list never shares a folder.

## Files and rows

The editor opens at `/tasks/{id}`. Add `?taskId={taskId}` to locate a row. Import one version 1 JSON file or one Markdown block tagged `colab-task-list`. An import creates a private file with a new UUID. Field, option and item IDs and role bindings survive the copy. Export omits the host-specific directory method. A workspace account ID can include periods, which older Colab clients may reject. The file can contain 30 fields, 100 options per choice field and 1,000 living tasks. Each text value has a 10,000 character limit. Enterprise titles and field or option names have a 180 character limit. The list is limited to 4 MiB.

The version 1 object has `title`, `roles`, `fields`, and `items`. Map the title role to a text field and the optional status and assignee roles to single_select and identity fields. Rows contain an ID and a values object keyed by field ID. Text, number, boolean, date, single_select, multi_select and identity use native JSON values. Dates are calendar dates in YYYY-MM-DD format. Store option IDs and use the identity returned by field search. Changing a label or color does not rewrite values. The server binds organization.people.search to its own directory adapter. Assignment alone never grants access or dispatches a job.

## Operations and access

Use `recruitment/docs/list` with `createTaskList`, or `recruitment/task-lists/list` with `create`. Use `recruitment/task-lists/editor` for the browser and Agent controller. It returns the complete list, access, revision and filtered row IDs. For writes pass the revision from that read and a single-entry edit array. Each entry replaces the previous draft as a unit.

```json
{"action":"update_task","expectedRevision":4,"edit":[{"taskId":"verify","changes":{"status":"done"},"expected":{"status":"doing"}}]}
```

The HTTP create endpoint takes an optional list and folderId. POST changes takes a single command with operation and its fields. Make one mutationId UUID per intended request and reuse it on an identical retry. The owner alone grants viewer or editor access, revokes it, archives or restores the list. Resolving `sem://docs/task-lists/{id}` or its `/items/{taskId}` child checks the reader's permissions each time. A Docs preview stores only the locator. A list reference reads twenty rows at a time and supports a revision-bound continuation.

PostgreSQL stores the ordered rows, field definitions, roles, membership and write receipts. A transaction locks the list and checks membership, revision and expected values before validating the candidate snapshot. Disjoint edits can merge across row revisions. A stale cell, changed schema, removed option still in use or changed full row during deletion rejects the write. Removed IDs stay retired. The shared socket invalidates authorized views after commit, including a client that has just lost access. Drafts stay in the open tab. Saving requires the API to acknowledge the write.
