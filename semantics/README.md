# Semantics

Independent Rust service for authorized asset discovery and invocation resolution. An application supplies one YAML file per asset. Each file contains business semantics, schemas and an `invocation` declaration; its relative filename without `.yaml` is the asset path. Metadata is the service's complete input contract. The Recruitment frontend authors page contracts in feature `schema.ts` files and derives their YAML at build time; API/table definitions are authored as YAML. PostgreSQL holds the generated search index and invocation mappings, published in one transaction. There is no separately maintained invocation registry.

The configured JWT issuer, audience, public key, introspection URL and asset-prefix grants apply equally to all four endpoints:

- `GET /v1/search?q=…&kind=…&mode=keyword` searches assets, page views and table columns.
- `GET /v1/view?asset_path=…` reads a definition, `asset#view`/`asset#column`, or a directory.
- `POST /v1/invocations/resolve` accepts `{asset_path, view?, params, operation?}` and returns an explicit page target or HTTP request description.
- `POST /v1/invocations/sql` accepts `{sql}` with quoted table asset paths and returns a controlled query request after resolving physical relations.

The invocation module extracts declarations from metadata, resolves deployment target origins, stores a revisioned projection, and converts asset requests through that projection. It does not execute business operations. The calling daemon uses its user's JWT for both discovery and execution. Page targets declare an origin, route and handler; functions declare method, path/query/body bindings; tables declare a data source, physical relation and controlled SQL endpoint. There are no Module Federation or Edge Function assumptions.

Run with `SEMANTICS_CONFIG` pointing to a configuration JSON and `SEMANTICS_DATABASE_URL` pointing to its own PostgreSQL database. See `../deploy/aliyun/semantics.example.json`. `--validate` checks the candidate catalog and targets without connecting to the database. Keyword search is active with `embedding: null`; optional configured embeddings add vector/hybrid retrieval with permission filtering before ranking.
