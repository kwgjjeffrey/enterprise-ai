# Controlled SQL API

- Authenticate through the normal application middleware. Keep read-only transaction, timeout, row cap and AST object/function allowlists on the server.
- Semantic resolution is not execution authorization. Never accept arbitrary physical tables, data-changing CTEs, SELECT INTO or utility statements.
