# Semantics service

- This is an independent, generic Rust service. It must not import Recruitment server models, providers, or daemon internals. Applications supply complete metadata that includes invocation declarations.
- Metadata files under a configured root define official asset identity by relative path without .yaml. Runtime definitions are complete content in asset_definitions with issuer/subject ownership; file imports must preserve runtime content. Invocation mappings and search indexes are service-owned, rebuildable projections of that metadata and activate in one transaction. Never require manually maintained mapping sidecars.
- JWT issuer, audience, public key, introspection, permitted asset prefixes and execution targets are configuration. Every search/view/resolve enforces the same identity and resource boundaries.
- Invocation returns explicit page/HTTP/SQL request descriptions. It never executes business HTTP, loads Module Federation, or assumes an Edge Function platform.
- Keep API/service/model/storage code with its owning domain. Preserve structured failures and bound queries and output.
- Test resource filtering, schema validation, parent/child references, exact target resolution and SQL object parsing. Do not rebuild a remote index as a read-only test.


## Access invariants

- Follow [the Semantics Access design](../docs/semantics-access.md). The static grant key is the canonical asset or catalog path. Keep one canonical asset catalog and one static grant store, `access_grants`, for both direct user and role grants. The resource tree and user-resource cache are derived projections.
- Keep CEL on role membership. Keep permission CTEs on table assets and enforce row and column access in the authenticated executor.
- Keep runtime ownership separate from static role assignment. A future private sharing flow must consult the same recipient grants across catalog discovery and execution.
- Extend the catalog with `access-resource` for standalone permission points when needed. That planned type has a stable asset path and no invocation. Do not create a second Resource metadata registry.
