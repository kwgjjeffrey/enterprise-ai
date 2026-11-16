# Semantics service

- This is an independent, generic Rust service. It must not import Recruitment server models, providers, or daemon internals. Applications supply complete metadata that includes invocation declarations.
- Metadata files under a configured root define official asset identity by relative path without .yaml. Runtime definitions are complete content in asset_definitions with issuer/subject ownership; file imports must preserve runtime content. Invocation mappings and search indexes are service-owned, rebuildable projections of that metadata and activate in one transaction. Never require manually maintained mapping sidecars.
- JWT issuer, audience, public key, introspection, permitted asset prefixes and execution targets are configuration. Every search/view/resolve enforces the same identity and resource boundaries.
- Invocation returns explicit page/HTTP/SQL request descriptions. It never executes business HTTP, loads Module Federation, or assumes an Edge Function platform.
- Keep API/service/model/storage code with its owning domain. Preserve structured failures and bound queries and output.
- Test resource filtering, schema validation, parent/child references, exact target resolution and SQL object parsing. Do not rebuild a remote index as a read-only test.
