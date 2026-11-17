# Department identity and job membership

Department delivery is owned by the dedicated department chat. No funnel query,
metric or `.trial` report is changed here. Migration 0030 belongs to departments;
0031 is reserved by the main chat for Application funnel. Production ATS source is `731b135190015962969d0cd1de0a28a4615f0edd`, activated as
`/opt/recruitment/releases/departments-731b135`. The main chat committed 0031
as `7fa37d1` after this activation; it must layer its backend release on top of
this department implementation, preserving migration 0030. That later backend
is not included in this department production acceptance.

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
FROM "recruitment/tables/jobs"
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


### Production delivery — 2026-11-18, Asia/Shanghai

The established `activate-recruitment.sh` backed up the database, ran a fresh
isolated-database preflight with production configuration and activated
`departments-731b135`. Source: `731b135190015962969d0cd1de0a28a4615f0edd`.
Verified Cargo home `/opt/recruitment/cargo-home` (registry linked to the prior
cache), target `/opt/recruitment/build-target`, toolchain and prior binary hash
before building. The offline release build compiled only ATS and internal query
code, retaining dependency caches. The first build had an incorrect revision
environment label and was discarded; the corrected 2m44s build is the published
binary. No Semantics binary/browser, Runner or Skill build was performed.

`semantics.py` checked the live migrated security-barrier view and reader grant,
then published only `recruitment/tables/jobs`. It preserved ATS PID/release,
both binaries/browser entries and Runner. The publisher supports table assets
only; page/API YAML was therefore overlaid from committed 731b135 onto that
current snapshot and activated with existing `activate-semantics.sh`, preserving
all unrelated official files. The final metadata release is
`/opt/semantics/releases/departments-pages-731b135`. Full catalog validation passed
with 90 assets. An immediate table publisher replay returned no-op, no build and
no restart. Regeneration from the live schema exactly matches committed jobs YAML.

The normal user's Chrome control connection and debugging port were unresponsive.
No personal profile was copied or replaced. Agent Dev Suite owned an independent
headless Chrome with a temporary acceptance identity, one-hour session and no
pre-existing job roles, using normal public DNS and trusted HTTPS at the actual
production hostname. Production workflow Run `20261117T164047Z-ebc5b0b2` passed
27 assertions: visible create/edit, parent/leaf filtering, rename/move and
persisted path repair, reload, owner retention, optional clear, keyboard Escape
focus, and expanded Job/configuration/list selectors at 390px. No page errors
were observed. Owned departments/jobs and the acceptance identity were removed.

Production metadata Run `20261117T164239Z-28906838`, final round
`20261117T164445Z-a219268f`, passed 11 assertions: authenticated discovery of all
four new page/API assets, JSONB field discovery, controlled semantic SQL using
fullPath containment, zero visibility of unrelated jobs, Schema/Data/Definition
preview and reload. Earlier locator failures are retained as failed rounds;
column headers include their type, virtualized columns require scrolling, and
hidden schema text must not be used as the Definition locator. These were test
locator repairs. This verifies browser-session authenticated discovery/SQL, not
a separate native CLI or live chat connection.

Final inspected production state: migration 30, 6 departments, 16 historical
jobs, 10 assigned references, 6 blanks, zero inconsistent name/path snapshots,
zero acceptance identities and zero acceptance jobs. ATS PID 1850233 was
unchanged throughout metadata publication and no-op replay. Receipts and hashes:
`regression_test/acceptance/departments-production-2026-11-18.json`. The main
funnel release may supersede these paths later; these are observed delivery facts.
