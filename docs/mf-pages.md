# Portable user MF pages

The page runner is a standalone browser entry, not the ATS shell. `/pages/<asset-path>` opens a shareable user page; `/mf/<asset-path>` embeds the same runner in ATS. The first starter is Talent Explorer. It calls the registered Talent HTTP API with the current viewer's identity. Page code/contract is shareable by its published URL; uploaded builds contain no business result snapshots or credentials. The existing API sign-in remains required for data.

## Shared execution and Agent protocol

`page-runtime/contracts` is the canonical schema, publication and accept/provide engine. ATS re-exports those modules. The release packager copies that same source into the builder SDK; user projects receive it when scaffolded. There is no separate Agent state. Human controls and `action.page` apply the same atomic validation and wait for actual API readback.

Both browser paths receive `page.invoke` and return `page.result`. An ATS chat retains its existing tab-bound daemon connection. The ATS page bridge routes `mf-page` targets to the mounted runner. The independent runner uses the daemon's `/api/pages` browser connection without starting Codex or chat. A CLI outside a conversation lists instances and explicitly supplies `--instance`; it never guesses a tab. A conversation cannot switch to another instance. The daemon verifies the published target with the API using its existing user grant. The initial contract supports the `main` section, parameter patches and observations; Agent form actions are not yet exposed.

The iframe inside ATS is a composition adapter for the independently runnable document. It is not presented as a data-exfiltration defense or as per-user backend isolation.

## Static files and publication

The platform's `pages` module is a small storage/registration adapter in the existing HTTP service, not an independent artifact-management service. Its four Function assets are `recruitment/api/pages/{begin,upload,activate,list}`. Every operation goes through `action.function`, the local daemon and the existing verified user credential. Owner ID and `users/<id>/pages/<name>` are derived server-side. There is no caller-supplied owner, raw token, service key or SSH publishing path.

1. Build locally with Vite and the official MF plugin. MF generates `mf-manifest.json`, `remoteEntry.js`, chunks and CSS. The same authored page schema generates `page.json` (runtime schema plus the Semantics publication projection).
2. Begin an immutable `(owner,name,version)` build with file paths, byte counts and SHA-256 hashes. Repeating identical metadata returns the same ID; changing bytes under the same version is rejected.
3. Upload base64 chunks of at most 48 KiB. Identical repeated chunks are idempotent. Offset mismatches, undeclared paths and foreign owners are rejected. This fits the existing bounded Skill IPC.
4. Activate only after all bytes and MF asset references validate. Registration uses the existing Semantics runtime-content API with an owner-scoped short-lived delegation. Activation is serialized per page and locks build writes. A cross-service failure returns failure and can be retried with the same build ID.
5. The user-page binding selects one immutable build. Activating an earlier build rolls back. Existing documents keep their already loaded module; reloads get the selected version. Static bytes live under `ATS_PAGE_FILES`, outside service releases, and `/page-files/<build-id>/...` serves them. Uploading a user page does not restart a service.

This is a request/file manifest, not another user-authored `artifact.json` format. MF's generated manifest is the module-loading protocol. Page semantics continue to use the existing schema publication protocol.

## Deployment boundaries

The developer publishes the platform adapter and the versioned runner once. `ATS_PAGE_RUNNER_DIR` selects the runner build, `ATS_PAGE_FILES` selects persistent user storage, and `ATS_INTERNAL_API_ORIGIN` can route authenticated API dispatch over loopback. User pages are subsequently uploaded by their own authenticated daemon and never copied into a developer release. The builder source/template and contract SDK are shipped with the Skill. A separate `recruitment-builder` Skill entry routes to the same installed toolchain.

Local disposable verification uses `regression_test/mf.config.yaml` and ports 4650/4651/4652/4654. The prototype remains in ignored `.trial/mf`; production code imports none of it.

## First published user page

Production Talent Explorer: `https://recruitment.zhiyuanwangluo.online/pages/users/49730002-8f0a-495c-99ee-90d2db50b1d0/pages/talent-explorer`. The ATS host is the same URL with `/mf/` instead of `/pages/`. It was scaffolded and built under `.trial/mf/user-talent-explorer` using the installed consumer Skill, then uploaded and activated through that user’s daemon credential. Platform deployment and user-page publication are separate operations. The production acceptance receipt is `packaging/verification/mf-pages-2026-11-16.json`.
