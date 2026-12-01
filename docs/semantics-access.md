# Semantics Access

The ATS process owns Semantics and uses the existing Semantics database through `SEMANTICS_DATABASE_URL`. Recruiting retains `DATABASE_URL`. Set `ATS_EMBEDDED_SEMANTICS_CONFIG` to its module configuration, with one trusted issuer and exact administrator subject IDs in `access`. The ATS sidebar exposes Permission Center at `/permissions`. The old Semantics listener is served by the same ATS process for compatibility with existing Agents. The separate service is inactive in production after cutover.

## Asset identity and grant storage

Semantics asset definitions are authoritative for asset identity and metadata. The official catalog is published from repository files to `asset_definitions` with `origin = 'file'`. An asset path is its relative filename without `.yaml`. Catalog nodes are prefixes of these paths.

In the access model, a **resource** is an authorization target. Today that target is identified directly by the Semantics asset or catalog path. `access_grants.resource` stores that path. There is no Resource table, separately issued Resource ID, or mapping to synchronize. The Roles resource tree comes from the official asset paths and their prefixes. Runtime assets and business-record IDs are outside that tree and are rejected by the static grant writers.

`access_grants` is the single write source for direct grants on static assets and catalogs. Its `users` column holds direct user grants and its `roles` column holds direct role grants. Asset **Access Policy**, Permission Center **Assets**, and Permission Center **Roles** edit the same grant records. The UI uses searchable principal selection and a searchable catalog tree. Selecting a catalog saves its path. Descendant grants are derived at read time.

Authorization matches any applicable direct-user or role grant on the path or its ancestors. If the path has at least one configured grant in that chain and none match, access is denied. A path with no configured grants in the chain retains default visibility. An empty grant restricts an asset only in the absence of a matching grant elsewhere in the chain. In particular, a grant to `all-users` on `recruitment` applies to every static descendant, including a descendant with an empty grant.

## Membership, cache and business enforcement

CEL belongs to `access_roles.rules`. The rule determines who belongs to a role. Explicit users in `access_roles.users` and users matched by CEL both qualify. The expression `true` matches all users evaluated by Access, including newly added users. Asset grants refer to roles and users. They carry no CEL membership expressions.

The authenticated administrator adapter accepts a complete attributes update through `PUT /api/semantics/access/users/{subject}` with body `{"as_leader":{"org_id":[],"user_id":[]}}`. An organization directory producer must supply these string lists for attribute-based rules. The ATS integration does not currently include automatic organization-directory ingestion. Replacing attributes invalidates that user's cache entry.

Each cache row is keyed by subject ID and stores a JSONB map such as `{"as_self":["recruitment","recruitment/tables/jobs"]}`. The cache includes expanded descendants and is a derived projection. Grant, role and catalog changes invalidate cached rows. Cache hits read by primary key. A miss rebuilds the subject under a per-subject transaction lock coordinated with the global policy barrier. The User resources audit uses the same projection.

ATS page and registered HTTP entry points consult asset authorization. The business handlers also enforce record permissions. An asset grant for Jobs or Applications governs use of that semantic capability. ATS determines which individual job or application records the caller can see and which changes they can make.

Table YAML may declare a read-only `row_sql` Permission CTE. ATS resolves the registered table, projects the permitted columns and applies the predicate under its constrained SQL reader identity. For example, Assessments uses:

```sql
SELECT * FROM ${source}
WHERE application_id IN (SELECT id FROM ${scope.applications})
```

The application scope resolves readable application IDs using the current authenticated ATS actor and the same reader relation as the API. Jobs has a corresponding job scope. The compiler also supports a registered column checked against `visiting_user.as_leader.org_id` or `user_id`. Database views remain an enforcement layer. The YAML in the repository is authoritative for official CTEs, and the online Access Policy editor displays them read-only.

## Runtime ownership and planned extensions

Private runtime assets use paths such as `users/<user>/tables/<table>` and store `owner_issuer` and `owner_subject` in `asset_definitions`. The path addresses the asset. The authenticated owner identity determines access. The owner can see the asset in the catalog and their resource projection. Static grants and role assignment do not provide cross-user sharing.

Two extensions were discussed and remain unimplemented:

- **Standalone permission points.** Where a business action has no existing page, API or table asset to authorize, introduce a Semantics asset of type `access-resource`. Its canonical path would be the grant key. The asset would carry a description and no invocation, appear in the static resource tree, and work with the existing grant and cache model. Business code would explicitly check that path at execution. This keeps metadata in one catalog and avoids a separate Resource registry and synchronization pipeline.
- **Owner-initiated private sharing.** The resource owner would share a particular asset from Semantics. Access would persist and enforce explicit recipient grants and provide audit and revocation. The initial design is user-to-user, read-only, with access evaluated as the recipient across browser, Agent and SQL. Shared pages and their private dependencies require separate authorization. Sharing a materialized private table shares its stored data. Sharing a live query or report lets the viewer's identity determine access to the source records.

## Cutover and recovery

`deploy/aliyun/activate-embedded-semantics.sh` guards both active release paths, backs up both databases, then transfers the listener to ATS. A database-specific peer mapping lets the ATS process connect as the existing Semantics database role. The module continues to use the existing Semantics database, including its runtime definitions. Official assets and the derived index are rebuilt from the preserved metadata release. On failed activation it restores the prior links and service configuration. Keep both database backups through acceptance.

For a later rollback, back up the current Semantics database and restore the previous service links and ATS environment. The legacy service resumes on the same database. Metadata-only publishing applies its validated snapshot using `ats-server --publish-semantics` while ATS remains running.

## Consumer routes during cutover

| Consumer | Active route |
| --- | --- |
| ATS Semantics page and Permission Center | ATS `/semantics` and `/permissions`, with authenticated `/api/semantics` handlers |
| Native Skill search, view, function preview and SQL resolution | ATS `/v1` when the runtime can confirm `/v1/health`. The installed legacy origin is still served by the same module after cutover |
| SQL and application API execution | ATS application endpoints returned by the invocation contract. The executor independently checks the current authorized catalog |
| Personal table and portable page registration | Existing ATS `/api/user-tables` and `/api/pages` entry points forward complete definitions to the embedded `/v1/assets` router |
| Official metadata registration | Existing metadata publisher validates the candidate and uses `ats-server --publish-semantics` with the current Semantics database |

Explicit runtime origin overrides remain supported for fixtures and custom deployments. The runtime chooses the compatible origin using the unauthenticated service health contract before sending an operation. It never retries a rejected or ambiguously completed operation against another origin.

The candidate runs on separate loopback listeners and disposable databases while the old deployment is serving traffic. If a cutover cannot pass its checks, the activator restores the old release at once. After activation, use `rollback-embedded-semantics.sh` with the cutover release name to return the Semantics listener to its former service while keeping the current ATS application release. Run this before enabling new policies if compatibility is still in doubt. The two databases remain separate throughout.
