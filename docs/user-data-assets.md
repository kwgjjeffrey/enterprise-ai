# User data and semantic assets

User tables are runtime data. Creating one does not build, publish or restart an
ATS or Semantics service. The existing recruiting permission rules remain intact.

## Storage and identity

| Item | Location | Identity and ownership |
|---|---|---|
| Typed user data | ATS PostgreSQL, `u_<owner UUID without hyphens>.<user table name>` | One dedicated PostgreSQL schema per user; independent typed tables retain user-defined names |
| Table storage registry | ATS PostgreSQL, `user_tables` | Table UUID, authenticated owner UUID, user-local name and semantic path |
| Complete semantic definition | Semantics PostgreSQL, `asset_definitions` | `users/<owner UUID>/tables/<name>`, complete source, owning issuer and subject |
| Search and invocation projections | Semantics PostgreSQL, existing projection tables | Derived from the complete definitions; never separately authored |

Use the stable ATS user UUID rather than display name or email: neither is a
unique, immutable account name today. These are user namespaces, not tenants.
Official authored assets still originate in `semantic-assets/`. Startup imports
replace only file-origin content and preserve runtime-origin definitions.

## Access

The browser session or native credential supplies identity; creation bodies
cannot choose an owner, physical schema, SQL binding or another user's path.
Personal tables currently belong to their owner alone. Metadata discovery and
SQL catalog resolution use the same authenticated asset grants. Semantics also
checks that a personal path belongs to the principal's subject.

Each user table has forced PostgreSQL row-level security tied to the trusted
transaction-local `ats.actor`. `ats_sql_reader` gets SELECT only, and has no
row-security bypass. The append API independently checks registry ownership and
the credential's asset scope. Physical table names are not accepted by run_sql.
Sharing a definition does not grant access to its data. Cross-user sharing and
additional policy types are not implemented by this change.

## Creation and imports

`POST /api/user-tables` accepts a user-local name, description, typed columns and
optional initial rows. It creates the table, owner policy and registry entry in
one ATS transaction. Its complete semantic definition is then registered through
the independent Semantics service using a short-lived, session-bound delegation
credential that never leaves the server.

The two services use separate databases. A failed or uncertain registration
therefore leaves an explicit `pending_registration` outbox, rather than pretending
the table is ready or dropping committed data. Repeating the same create
definition completes registration without importing the initial rows twice.
Once ready, its name cannot be overwritten by another create request.

`GET /api/user-tables` lists only the caller's tables, their physical schema/table and lifecycle status. Normal `POST /api/user-tables/<UUID>/rows` remains an owner-only append for ready tables.

Browser uploads and the Superpower Builder use the same import protocol:

- `POST /api/user-tables/imports`: declare the reviewed schema, stable importKey, source file name/SHA-256 and expected row count. Repeating an identical import key resumes that job.
- `POST /api/user-tables/imports/<UUID>/batches`: sequential `{index, rows}` batches. Receipt hash and data commit together; identical replays return the original receipt and different contents for that index are rejected.
- `POST /api/user-tables/imports/<UUID>/complete`: require the exact expected row count, then register the semantic asset. It is safe to retry completion or pending registration.
- `POST /api/user-tables/imports/<UUID>/cancel`: discard an owner-only unfinished import. Ready tables cannot be deleted through this operation.

Until completion, the table is listed as importing but is excluded from semantic SQL and previews. Source name/hash, field descriptions and import row count are recorded; the source file remains with its user. This imports data, not a durable attachment download service.

ATS provides a general Add menu (Page, Table, Wiki) above the resource tree. It inserts editable text and typed input/local-path placeholders into the chat composer. There is no GUI data uploader. Table details insert a separate Update data prompt. The installed `builder/table/import_table.py inspect|upload` handles CSV, TSV, XLSX and JSON; XLSX needs its optional requirements-import.txt. It checks the file before writing and uses bounded batches. Reuse the same --receipt to retry safely, including a lost response. The native picker returns only an explicitly selected absolute file/directory path. File parsing and import happen through the Agent commands; choosing a path does not transmit file contents. Table alteration, ready-table deletion and cross-user sharing remain separate capabilities.

## Discovery and preview

ATS provides `/semantics`, backed by `/api/semantics/catalog`, an authenticated
server-side proxy to Semantics. It preserves the asset path hierarchy as a folder tree, including `recruitment/`
and the authenticated user’s `users/<UUID>/` branch, and shows available tables,
pages and APIs with their complete definitions. Search retains matching ancestors
in the tree. Folder and same-stem file identities remain distinct. Its URL-backed filters, selection and panel use the
same page schema and accept/provide state for people and Agents.

The table Data panel sends `SELECT * FROM "<asset path>" LIMIT 200` directly to
`POST /api/sql/query`. CLI, Python and browser previews therefore share semantic
binding, SQL validation, actor identity, credential scope and database policies.
The executor reads current definitions from Semantics instead of a compiled
catalog. User tables can join recruiting tables in the same database through
that endpoint. Preview is explicitly bounded; it is not a total table count or a
change to the normal SQL result contract. No lazy DataFrame, large-query engine
or precomputation mechanism is introduced here.
