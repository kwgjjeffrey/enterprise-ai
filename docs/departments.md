# Department identity and job membership

Department delivery is owned by the dedicated department chat. No funnel query,
metric or `.trial` report is changed here. Migration 0030 belongs to departments;
0031 is reserved by the main chat for Application funnel. The final immutable
source revision and production receipts will be recorded below before handoff.
No production build or activation has started yet.

## Stored protocol

`workspace_settings(key='departments').value` is JSONB:

```json
{"revision":4,"nodes":[
  {"id":"11111111-1111-4111-8111-111111111111","name":"Engineering","parentId":null,"fullPath":["11111111-1111-4111-8111-111111111111"]},
  {"id":"22222222-2222-4222-8222-222222222222","name":"Platform","parentId":"11111111-1111-4111-8111-111111111111","fullPath":["11111111-1111-4111-8111-111111111111","22222222-2222-4222-8222-222222222222"]}
]}
```

Nodes are stored as a flat tree with parent links and materialized UUID paths.
Names are display data, unique case-insensitively within each parent; IDs survive
rename and move. Maximum 1000 nodes and 20 levels. GET returns stored values;
path computation happens only on configuration writes. The UI assembles nested
options from parent links for rendering; it does not invent or persist paths.

`jobs.department_ref` is nullable JSONB:

```json
{"id":"22222222-2222-4222-8222-222222222222","name":"Platform","fullPath":["11111111-1111-4111-8111-111111111111","22222222-2222-4222-8222-222222222222"]}
```

NULL means unassigned. The API exposes `departmentId`, `departmentRef` and the
legacy `department` display string. Forms and Agents write the same nullable
`departmentId`; supplied snapshots are never trusted. The server resolves the
selected UUID against locked configuration. Owner, hiring manager, collaborators,
evaluator defaults and interviewer defaults retain their existing behavior.

## SQL contract for reports

```sql
SELECT id, title, department_ref
FROM recruitment.tables.jobs
WHERE (department_ref->'fullPath') @>
      '["11111111-1111-4111-8111-111111111111"]'::jsonb;
```

This matches the selected department itself and every descendant. Sibling names,
substrings and renamed labels cannot affect membership. NULL references do not
match. The published `ats_visible.jobs` view preserves its security barrier,
account role predicate and reader grant. The physical index is:

```sql
CREATE INDEX jobs_department_full_path ON jobs
USING gin ((department_ref->'fullPath') jsonb_path_ops);
```

Use that exact expression for index eligibility. The HTTP Job list adds the
containment predicate only when `departmentId` is present, keeping it available
to generic prepared plans. It retains the existing search, status and actor
predicates. Tiny result sets may reasonably use a sequential scan; index use
is verified with representative selective data, not asserted for every query.

## Writes, consistency and compatibility

GET `/api/config/departments` returns `{revision,nodes}`. PUT accepts
`{id:null|UUID,name,parentId:null|UUID,expectedRevision}` and returns
`{id,configuration}`. DELETE `/api/config/departments/{id}` accepts
`{expectedRevision}` and returns the saved configuration. Mutations require the
existing authenticated session. They lock the configuration row FOR UPDATE,
validate the revision and hierarchy, materialize paths, and update affected job
snapshots/display names in one transaction. A stale revision returns 409. The
editor pins its loaded snapshot instead of silently upgrading the revision when
the API cache refreshes. Reload explicitly to discard a stale draft.

Job writes hold FOR SHARE on that same row through their own commit. This
serializes moves/renames/deletions with snapshot creation and reassignment, while
allowing independent jobs to save concurrently. Children prevent deletion; any
job reference also prevents deletion. Move cannot introduce a cycle. There is
no read-time recursive repair, and no stale-path window between configuration
and job updates.

Migration 0030 inspects existing nonempty trimmed `jobs.department` values and
creates one root per distinct name, then backfills references. It does not infer
hierarchy from names or split separators. Empty historical text stays unassigned.
The production preflight found 16 jobs, 6 distinct nonempty names and 6 blanks.
The legacy text column stays as a server-maintained compatibility display field.
Old clients may send a name only when it exactly matches one configured node;
unknown or ambiguous text returns 400. New clients send departmentId, which takes
precedence; explicit null clears assignment. PUT remains a replacement operation:
clients must retain unchanged fields, as with existing job people fields.

## Component choice and single state

Inspected the installed omni-builder SKILL.md, page/SKILL.md,
common-components.md, schema-and-components.md, and actual mother TreeSelect,
SelectShell and `f.tree` implementation. Whole-tree mode supports selecting
parents, expansion, search, clearing and keyboard interaction. It is suitable;
no new tree picker or generic popup is implemented. The existing mother source
and SHA256 remain recorded in `frontend/src/components/omni/source.json`.
`department-source.ts` adapts the real API to whole-tree options. The host
`department` rendering hint maps to the real `f.tree`; values remain UUIDs.
English labels and seeded full-path labels are reviewed consumer adaptations.

Consumers are configuration node selection and parent selection, Job create,
Job edit and Job list filter. All flow through SemanticControl/AutoInput, the
same schema and accept/provide controller. Dynamic choices are exposed as
`options.departments`; configuration nodes/revision and job snapshots are
observed through declared page returns. Generated page metadata is derived from
schema.ts. No second Agent draft or name-based filter exists.

## Verification and delivery

Backend integration Run `20261117T162214Z-3b5238cf` passed the real API checks,
including path persistence after rename/move, ambiguous/unknown selection,
ancestor/leaf/exact-name isolation, blocked deletion, stale revision, simultaneous
job/config writes and retained owner/collaborator access. A separate disposable
historical database verified migration behavior. A transaction-local 50,000-job
fixture and EXPLAIN ANALYZE BUFFERS verified the actual GIN index, containment
predicate and absence of Recursive plan nodes; representative rows were rolled
back. Exact plan evidence will accompany the production receipt.

Browser Run `20261117T162359Z-092b4a0b` final round `20261117T163002Z-35c68946` passed 35 department assertions and 30 existing people assertions. Its first round was
cancelled because the test retained a closed synthetic page-channel socket after
reload. That is test transport rot, not a passing result. Its owned records were
removed before retry. The synthetic channel exercises the actual mounted
accept/provide controller against the real API; it does not prove a live daemon
or Codex App Server connection. Chat behavior is outside this change.

Local checks: component provenance/forbidden-control gates, semantic derivation/audit, frontend typecheck/build and page tests, Rust department test, workspace clippy with warnings denied and formatting passed. API/schema generated metadata validated against the isolated query view and reader grant. See `regression_test/acceptance/departments-2026-11-18.json` and the adjacent EXPLAIN JSON.
