# Semantics service

- This is an independent, generic Rust service. It must not import Recruitment server models, providers, or daemon internals. Applications supply metadata and invocation bindings.
- Metadata files under a configured root define asset identity by relative path without .yaml. Bindings are separate and activated with the same catalog revision. Database indexes are rebuildable projections.
- JWT issuer, audience, public key, introspection, permitted asset prefixes and execution targets are configuration. Every search/view/resolve enforces the same identity and resource boundaries.
- Invocation returns explicit page/HTTP/SQL request descriptions. It never executes business HTTP, loads Module Federation, or assumes an Edge Function platform.
- Keep API/service/model/storage code with its owning domain. Preserve structured failures and bound queries and output.
- Test resource filtering, schema validation, parent/child references, exact target resolution and SQL object parsing. Do not rebuild a remote index as a read-only test.
