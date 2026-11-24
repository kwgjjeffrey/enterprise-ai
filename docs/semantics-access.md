# Semantics Access

The ATS process owns Semantics and uses the existing Semantics database through `SEMANTICS_DATABASE_URL`. Recruiting retains `DATABASE_URL`. Set `ATS_EMBEDDED_SEMANTICS_CONFIG` to its module configuration, with one trusted issuer and exact administrator subject IDs in `access`. The ATS sidebar exposes Permission Center at `/permissions`. The old Semantics listener is served by the same ATS process for compatibility with existing Agents. The separate service is inactive in production after cutover.

Permission Center and the selected asset editor write the same asset grant records. A rule is CEL source, with `visiting_user.as_leader.org_id` and `visiting_user.as_leader.user_id` supplied as string lists. Direct users and matched roles grant access. Grants on a parent path apply to all descendant paths. A configured asset with no grants is restricted. Existing paths without a configured grant retain their existing visibility. The browser uses the copied Omni Button, Field, Input, Textarea and Tabs components. The editable resource lists accept canonical IDs separated by whitespace.

The authenticated administrator adapter accepts a complete attributes event through `PUT /api/semantics/access/users/{subject}` with body `{"as_leader":{"org_id":[],"user_id":[]}}`. This is the ownership boundary for organization attributes. An organization directory producer must supply those values for CEL rules to match. A change replaces one user's attributes and invalidates that user's projection together.

Each cache row has a subject ID and JSONB map of identities to unique resource IDs. Grant, role and catalog changes invalidate cached rows in the publishing transaction. On a cache miss, consumers rebuild and insert that user's expanded resource set under the same transaction lock. Reads hit one row by primary key. The audit lookup reads the same projection and materializes it if it is missing.

Row SQL accepts this query body with an exposed table column and either leadership attribute.

```sql
SELECT * FROM ${source} WHERE department_id = ANY(:visiting_user.as_leader.org_id)
```

ATS compiles an access CTE inside each table projection, with the subject attributes bound through a transaction-local setting. It executes on the existing read-only SQL role, through the existing registered relation. Existing database access rules also apply. Legacy and canonical table paths use the same projection. Conditional forms beyond membership in a single attribute list require an extension to the shared compiler.

The ATS workspace checks declared page routes against the same cache. Registered HTTP operations are checked by the ATS backend before the domain handler. Existing business authorization still runs on each handler. Portable pages retain their original ownership and publication checks.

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
