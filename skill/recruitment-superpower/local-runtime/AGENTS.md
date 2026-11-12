# Local daemon

- Listen on loopback and require the configured application origin on WebSocket upgrades. Keep the browser event format separate from the Codex App Server protocol so another runtime can be added without changing Talent.
- Codex App Server owns ATS thread creation, listing, history and resume. Keep session state in memory; do not add another history store or expose unrelated Codex sessions.
- Preserve live tool events, generated images and scoped file previews. Never expose unrestricted local file reads. Page actions from the bundled Skill stay on the chat's browser connection and resolve the explicitly identified asset through the independent Semantics service. Keep application credentials, configuration and pending authorization in SQLite; never store chat history there.
- Verify protocol changes in a browser against the local Codex runtime.
