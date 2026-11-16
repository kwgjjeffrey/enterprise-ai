# Semantic query compiler

- Keep this crate generic and free of application, database and network dependencies.
- Accept logical asset paths only. Bind relations and exposed columns from trusted catalog definitions.
- Validate the complete input AST before introducing trusted projections. Preserve CTE lexical scope, aliases and every reference in joins, subqueries and set operations.
- Execution identity, row policies and limits belong to the authenticated executor.
