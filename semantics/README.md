# Semantics

Independent Rust service for authorized asset discovery and invocation resolution. An application supplies one YAML file per asset. Each file contains business semantics, schemas and an `invocation` declaration; its relative filename without `.yaml` is the asset path. Metadata is the service's complete input contract. The Recruitment frontend authors page contracts in feature `schema.ts` files and derives their YAML at build time; API/table definitions are authored as YAML. PostgreSQL holds the generated search index and invocation mappings, published in one transaction. There is no separately maintained invocation registry.

The configured JWT issuer, audience, public key, introspection URL and asset-prefix grants apply equally to the metadata and invocation endpoints:

- `GET /v1/search?q=…&kind=…&mode=keyword` searches assets, page views and table columns.
- `GET /v1/view?asset_path=…` reads a definition, `asset#view`/`asset#column`, or a directory. An empty path lists all permitted files, including an empty result when no files are granted.
- `GET /v1/source?asset_path=…` reads the exact activated YAML, including comments, under the same asset grants. Only a complete file identity is accepted.
- `POST /v1/invocations/resolve` accepts `{asset_path, view?, params, operation?}` and returns an explicit page target or HTTP request description.
- `POST /v1/invocations/sql` accepts `{sql}` with quoted table asset paths (or a scalar SELECT when exactly one authorized SQL destination exists) and returns a controlled query request containing the original semantic SQL. The authenticated execution service independently binds its canonical catalog and applies column and row policies.

The invocation module extracts declarations from metadata, resolves deployment target origins, stores a revisioned projection, and converts asset requests through that projection. It does not execute business operations. The calling daemon uses its user's JWT for both discovery and execution. Page targets declare an origin, route and handler; functions declare method, path/query/body bindings; tables declare a data source, physical relation and controlled SQL endpoint. There are no Module Federation or Edge Function assumptions.

Run with `SEMANTICS_CONFIG` pointing to a configuration JSON and `SEMANTICS_DATABASE_URL` pointing to its own PostgreSQL database. See `../deploy/aliyun/semantics.example.json`. `--validate` checks the candidate catalog and targets without connecting to the database. Keyword search is active with `embedding: null`; optional configured embeddings add vector/hybrid retrieval with permission filtering before ranking.

## Metadata browser

The service root hosts an independent React browser from `web/`, next to its executable. Override that directory with `SEMANTICS_WEB_DIR` for development. Build with `npm ci --prefix semantics/web` and `npm --prefix semantics/web run build`; the build checks component provenance, forbidden controls, TypeScript and resource-tree tests. Copy `semantics/web/dist/` to the release's `web/` directory. No ATS frontend or business models are imported.

Select **Sign in** to use the existing application auth session and account policy. `browser_auth` configures this service's public origin, the application's authorization URL, and its existing token endpoint. The reference application exposes `/api/auth/semantics/authorize`: an existing signed-in session returns immediately; otherwise the normal configured provider login runs first. The callback is fixed from `ATS_SEMANTICS_ORIGIN`; native agent callbacks remain loopback-only. Both browser and agent grants use the same PKCE code store, signing keys, refresh rotation, account allowlist and revocation/introspection policy.

Semantics holds the resulting credentials server-side behind an opaque HttpOnly browser-session cookie. Concurrent reads serialize refresh rotation, while each read still verifies the issuer, account and asset grants. Sessions expire after twelve hours or a service restart; existing auth signs them in again. Application logout invalidates browser access through the same grant introspection used by agents. No token entry, browser token storage or separate account registry is used. `/v1` continues to require a Bearer header; browser sessions are accepted only by `/ui/api`. Login uses single-use state and PKCE, callback URLs cannot be supplied by the caller, local return paths are bounded, and adapter responses use `no-store`.

The left pane presents authorized files by their metadata paths, with folders before files and separate identities for e.g. `jobs/` and `jobs.yaml`. Search matches path, display name, description and kind. The right pane renders page views grouped by business purpose with separate record locators, inputs, observations and actions, function input/output schemas, table columns and invocation declarations, plus the original YAML. The URL's `asset` and `mode` parameters are the single selected-file/display state and survive reload and browser history. On narrow screens the tree sits above the preview.

Component selection and immutable copy-in hashes are recorded in `web/component-sources.json`, and the build verifies `web/component-inventory.json`. Browser acceptance evidence lives in `docs/component-audit.md` at the repository root.


Page metadata uses `schema_version: 3`. Each independently addressable page has its own asset. Single-view pages declare `params`, `requires`, `returns` and `actions` directly. A page with real tabs is a short index: each entry names a view and references its own metadata file. A tab file has `type: page`, `page` (its owner), `view`, and that tab's contract; it is not another UI page. The catalog verifies both directions and indexes those resources as views. Calling the page with a selected view or calling its explicit view asset resolves the same live UI state.

Action forms are not views. An action declares its parameters, prerequisites and persisted returns; `submit: false` fills/reads its controlled editor without submitting. Full execution validation stays in the frontend schema and business API. Generic CLI conventions live in the distributed Skill, not in each asset. Invocation remains an explicit declaration inside metadata; the service derives all target mappings from it, including referenced views and action editor navigation.

Page and view declarations live in separate frontend source files. The generated files are audited independently for correct boundaries, references, unsupported fields and excessive size. Metadata browser preview follows view references and separates parameters, reads, actions and Invocation. Run frontend typecheck/page tests/build, service tests and browser component/typecheck/tests/build before deploying frontend and metadata from the same source.

Recruitment Skill search/view commands default to YAML. Business page metadata distinguishes Talent and Application ownership. Sections are page parameters, not assets. Use `view PAGE --section NAME` to inspect a section. Returns describe actual field paths without output JSON Schema; input choices describe an invoke read. Form pages reuse the shared controlled UI.

## Runtime content

`asset_definitions` stores complete sources. Startup imports only file-origin definitions and preserves runtime-origin content. `GET /v1/catalog` returns definitions under the same asset grants as view/search, with runtime ownership checked against both issuer and subject. `POST /v1/assets` registers content through a trusted server-side `assets:register` delegation confined to that user’s path; ordinary consumer credentials cannot author execution bindings. Registration and derived search/invocation projections commit together. Live metadata and invocation reads use current persisted definitions, without restarting the service.
