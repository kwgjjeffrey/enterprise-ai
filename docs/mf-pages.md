# User page platform: formal design

The platform hosts user-built API frontends. Reports are one use case; this contract also supports ordinary interactive pages. A user develops locally, compiles static MF files, publishes through their authenticated daemon, and shares a standalone URL. Agent Apps embeds the same runner and controls the same visible page through Chat. No user page is installed as part of an ATS developer release.

## Components and ownership

```mermaid
flowchart LR
  A[User project: schema + frontend] --> B[Superpower Builder: check + local compile]
  B --> C[Precompiled MF files + page.json]
  C --> D[User daemon: authenticated Function calls]
  D --> E[ATS page storage + active binding]
  E --> F[Independent runner]
  E --> G[ATS embeds the same runner]
  F --> H[Viewer identity → registered APIs]
  G --> H
  I[Chat Superpower: action.page] --> G
  J[Explicit standalone instance] --> F
```

`skill/recruitment-superpower/builder/` is the module router. `builder/page/` owns the page guide, project scaffold, compiler orchestration, upload/verification commands, templates and packaged SDK; `builder/table/` owns table imports and their optional dependencies. `server/src/pages/` stores immutable builds and owner-scoped active bindings in PostgreSQL plus persistent static files. `page-runtime/runner/` is an independently built static MF host; it imports neither the ATS shell nor Chat. `page-runtime/contracts/` is the canonical schema, publication, accept/provide and typed module ABI. Packaging copies that SDK into the user's project. ATS re-exports the same contract source.

The runner is embedded in an iframe to reuse a complete independently runnable document. Its purpose is portability/composition. The API provider/session remains required for business data; standalone does not mean the backend is bundled into a static page.

## Namespaces

| Identity | Source and scope |
|---|---|
| User namespace | `users/<immutable-auth-user-id>`, derived by the server from the verified identity; stable across display-name changes |
| Page asset | `users/<user-id>/pages/<name>`; name unique within that user only |
| Version | Immutable `(owner-id, name, version)`; default is the compiled-file digest |
| Static files | `/page-files/<server-build-uuid>/...`; immutable and independent of service releases |
| MF remote name | `page_<project-uuid>_<source-digest>` generated at local compilation; no fixed Talent/global remote name |
| Runner instance | Fresh UUID per document; explicit selection outside an originating ATS conversation |

Users can independently publish the same page name and version. Their bindings, build IDs and static paths differ. Build-management queries and writes filter the authenticated owner. The caller cannot provide an owner/namespace field. A local project ID is module identity, not authorization. Each runner document loads one selected build; libraries/styles are bundled with that remote, with no shared React singleton imposed on ATS.

## Development and compilation

The installed [Builder page guide](../skill/recruitment-superpower/builder/page/SKILL.md) is the executable workflow. Users choose where source lives. `new` creates a self-contained project with a lockable package, stable project ID, TypeScript config, business source and a fixed local `@recruitment/page` dependency archive. Builder owns component sources in `builder/page/components/` and checks/builds in `builder/page/tooling/`; canonical contracts are injected into that archive from `page-runtime/contracts/`. No UI, SDK, host-adapter or build-tool source copies are maintained in the page. `--template report` adds the optional `src/page.viz.ts` SQL/channel definition while retaining the standard Page ABI. Schema defines inputs and actual observed outputs; visible controls and Agent calls use the same accept/provide state.

`build` installs dependencies locally, checks component provenance and TypeScript, validates JSON Schemas, then runs Vite with the official MF plugin. It emits compiled ES modules/CSS/static assets, standard `mf-manifest.json` and generated `page.json`. The latter contains the existing execution/publication schema plus a module ABI declaration `{protocol: "recruitment-page", version: 1, remote: "..."}`. It is generated from source, not independently authored alongside another artifact manifest.

`.recruitment/build.json` is a local receipt of source/output hashes; it is not uploaded or used by the runner. Publishing rejects missing receipts, changed source, altered output, missing MF assets, incompatible protocol, source TS/JSX or a non-module entry. Build tools are development dependencies. The server and runner have no npm/Vite/transpiler/compile-on-load path. Browsers download and execute the already compiled JS/CSS. Existing trial builds without an ABI declaration remain compatible; new scaffolds declare ABI v1.

Official protocol references: [Vite integration](https://module-federation.io/integrations/build-tool/vite.html), [MF manifest](https://module-federation.io/configure/manifest.html), [manifest fields](https://module-federation.io/guide/advanced/manifest-fields.html). Package versions are pinned in the scaffold and runner lockfiles.

## User publication and recovery

1. Builder validates the local build receipt. It does not compile during `publish`.
2. `recruitment/api/pages/begin` receives name/version, generated page contract and file paths/sizes/SHA-256 hashes. The daemon supplies the user credential. Identical metadata returns the same build ID and its `ready` state; different bytes under the same owner/name/version return conflict.
3. `upload` sends at most 48 KiB per chunk through the same authenticated Function path. Offsets and repeated bytes are checked. An incomplete upload resumes identical chunks; an already ready build skips uploads.
4. `activate` locks the owner/page and build, validates all bytes and generated MF references, checks ABI and compiled page-contract equality, registers page semantics and switches the active binding. Failures leave the previous binding selected and can be inspected/retried. The cross-service registration is not a distributed transaction; repeating activation reconciles the same definition.
5. Builder records returned namespace/asset/build/version/URLs in local `.recruitment/publication.json`. `versions` shows the user's builds and `active` flags; `activate BUILD_ID` selects an earlier version for rollback. Existing loaded documents retain their version until reload.

Files persist under `ATS_PAGE_FILES` (`/opt/recruitment/user-pages` in production), outside `/opt/recruitment/releases`. Uploads require no backend deployment or service restart. This is an adapter in the existing API, not another artifact-management microservice.

## Runner and Agent ABI

The MF expose is `./Page`, exporting `mount(element, context) → cleanup`. The Builder dependency’s `mountPage(View)` supplies that adapter, React context and portal cleanup; the Runner protocol is unchanged. `PageContext` supplies page/build identity, current parameters and schema, `accept`, `subscribe`, `pending`, `provide`, `fail`, and the typed `api` callback. `provide` must represent the corresponding actual loaded API result; stale requests must not overwrite it. Unmount cleans up UI, subscriptions and effects.

`/pages/<asset>` opens the runner independently. `/mf/<asset>` embeds it in [Agent Apps](agent-apps.md). The `/agent-apps` directory includes standalone pages and installed apps. `/custom-pages` remains an alias. In both modes a page request identifies the explicit asset, `main` section, method, parameters and host target. Replies wait for the real API result and return the loaded build ID, parameters and validated observation.

Inside ATS, the existing tab-bound daemon/Chat connection sends `page.invoke` through the existing page bridge to the runner; `page.result` returns through that same connection. Parent/frame communications check origin and window; parameter updates retain the Chat hash. The runner sends `page.params.query` as a bare serialized query string. The ATS adapter applies it only to the host URL search; the page asset pathname and iframe source remain stable. A parameter update must not reload either document or reopen a published asset. Embedded acceptance exercises sort/filter/reset and verifies the same runner instance and zero document requests, then explicitly reloads to restore the accepted query. Independent documents use the daemon's lightweight `/api/pages` connection without starting Codex/Chat. Outside a conversation, callers list instances and supply an explicit instance ID. Conversations cannot switch their originating tab. The business state and module execution are identical; only the transport adapter differs.

API calls resolve registered Function assets and forward the current viewer's authenticated browser identity. Sharing code never copies the author's session or result snapshot. ABI v1 supports main-section parameters and observations; Agent form actions are not part of this version.

## Scripted acceptance

`verify PROJECT` checks the authenticated user's active build, compares local/server file manifests, and reads every published static file back with size/SHA-256 validation. It reports `static_verified`, with browser verification explicitly absent.

`verify PROJECT --instance ID [--params JSON]` additionally invokes the selected standalone document; `--browser` invokes the originating ATS Chat tab. It requires actual observed state and matching loaded build ID; an old open document must be reloaded. Success reports `verified`. Local verification receipts contain outcome/identity only, not business rows. This generic check complements the requested manual/business assertions; it cannot prove arbitrary page logic correct.

Regression coverage includes build freshness, precompiled-output/protocol validation, immutable repeated publication, active-build checking, same-name owner namespaces, static readback, standalone and ATS invocation, real API results, empty/error states, keyboard/narrow/reload and Chat history. Production releases must be verified using the installed Skill through the real user daemon. Developer SSH deploys only the generic platform/runner.

## Builder-owned visualization

The standard component dependency includes the actual Omni `viz/block` declaration, SQL compiler and AutoViz rendering implementation. Its Viz entry owns the existing authenticated SQL client, response validation, cancellation, request lifecycle and actual observation. Business source declares SQL, result columns, filters and channels; `vizView()` derives the same main-view contract consumed by standard controls and the Agent. There is no page-owned host adapter, new Runner feature or visualization backend. Components compile into the immutable MF build; they are not fetched from the Runner at runtime.

The dependency carries component provenance and shared checks. `update-components PROJECT` refreshes that pinned dependency/lock while preserving business source and identity; rebuild and browser verification precede publication. Existing source-copy projects remain loadable/buildable and migrate via a fresh project, preserving the original source.

### Parameter synchronization regression (2026-11-19)

A host regression assigned the runner’s bare query string to React Router `pathname`. Sorting therefore changed the asset identity, replaced the iframe document and opened a nonexistent asset. `PortablePage` now writes only `search` while retaining the pathname and conversation hash. Dev Suite case `ats.pages.mf.parameter-sync` reproduces the former broken URL and checks embedded sort/filter/reset, stable runner identity, zero document/open-asset requests, explicit reload and narrow width against the real API. Standalone report checks do not cover this host adapter.
