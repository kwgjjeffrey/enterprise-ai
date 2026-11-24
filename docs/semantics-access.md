# Semantics Access

Enable the Semantics `access` configuration with one trusted issuer and exact administrator subject IDs. Set `ATS_SEMANTIC_ACCESS=1` in ATS once the matching Semantics and ATS binaries are active. With Access disabled, the existing issuer, asset-prefix and database permissions apply.

Permission Center and the selected asset editor write the same asset grant records. A rule is CEL source, with `visiting_user.as_leader.org_id` and `visiting_user.as_leader.user_id` supplied as string lists. Direct users and matched roles grant access. Grants on a parent path apply to all descendant paths. A configured asset with no grants is restricted. Existing paths without a configured grant retain their existing visibility. The browser uses the copied Omni Button, Field, Input, Textarea and Tabs components. The editable resource lists accept canonical IDs separated by whitespace.

The authenticated administrator adapter accepts a complete attributes event through `PUT /ui/api/access/users/{subject}` with body `{"as_leader":{"org_id":[],"user_id":[]}}`. This is the ownership boundary for organization attributes. An organization directory producer must supply those values for CEL rules to match. A change replaces one user's attributes and invalidates that user's projection together.

Each cache row has a subject ID and JSONB map of identities to unique resource IDs. Grant, role and catalog changes invalidate cached rows in the publishing transaction. On a cache miss, consumers rebuild and insert that user's expanded resource set under the same transaction lock. Reads hit one row by primary key. The audit lookup reads the same projection and materializes it if it is missing.

Row SQL accepts this query body with an exposed table column and either leadership attribute.

```sql
SELECT * FROM ${source} WHERE department_id = ANY(:visiting_user.as_leader.org_id)
```

ATS compiles an access CTE inside each table projection, with the subject attributes bound through a transaction-local setting. It executes on the existing read-only SQL role, through the existing registered relation. Existing database access rules also apply. Legacy and canonical table paths use the same projection. Conditional forms beyond membership in a single attribute list require an extension to the shared compiler.

The ATS workspace checks declared page routes against the same cache. Registered HTTP operations are checked by the ATS backend before the domain handler. Existing business authorization still runs on each handler. Portable pages retain their original ownership and publication checks.
