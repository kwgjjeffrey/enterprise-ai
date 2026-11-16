# Controlled SQL API

- Authenticate through the normal application middleware. Keep read-only transaction, timeout, row cap and AST object/function allowlists on the server.
- Semantic resolution is not execution authorization. Never accept arbitrary physical tables, data-changing CTEs, SELECT INTO or utility statements.

- Accept only semantic asset paths and one SQL string. Read the current authoritative table definitions from the authenticated Semantics service, never from caller bindings, compiled catalogs or a separately authored registry. Preserve credential asset grants as well as the authenticated actor.
- Execute with transaction-local actor/search path and the non-login ats_sql_reader role; provisioning failure must not fall back to the application role.
- Return ordered column metadata and positional rows. Preserve duplicate labels, empty schemas and exact numeric JSON through the daemon and Python transports.
