# Local daemon

- Listen on loopback and require the configured application origin on WebSocket upgrades. Keep the browser event format separate from the Codex App Server protocol so another runtime can be added without changing Talent.
- Codex App Server owns ATS thread creation, listing, history and resume. Keep session state in memory; do not add another history store or expose unrelated Codex sessions.
- Preserve live tool events, generated images and scoped file previews. Never expose unrestricted local file reads. Page actions from the bundled Skill stay on the chat's browser connection and resolve the explicitly identified asset through the independent Semantics service. Keep application credentials, configuration and pending authorization in SQLite; never store chat history there.
- Verify protocol changes in a browser against the local Codex runtime.
- Share the verified HTTPS client across authorization, Semantics and API execution. Keep standard roots and hostname verification; use the explicit modern Rustls provider. Never replay a write or rotating refresh after an ambiguous response loss. Remote/proxy failures must preserve credentials and identify the stage separately from local runtime health. A Semantics 401 may force an access-token refresh using the existing grant; it must not erase that grant before the authorization server rejects it.

- Chat Builder dependency preparation is a typed operation restricted to artifact-workspace projects and checked npm locks. Install scripts and Git dependencies remain disabled in the native installer. Do not relax the Agent network sandbox or run arbitrary project commands in the host process.

- Chat compiled-file verification is a typed checksum operation against the configured application origin and /page-files/<build UUID>/ only. Return a receipt rather than proxying response content. Both Builder operations must pass through the actual sandbox file-channel allowlist.
