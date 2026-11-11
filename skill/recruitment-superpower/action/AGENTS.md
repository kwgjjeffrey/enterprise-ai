# Page action

- Keep the CLI's request and result bounded. Use the per-chat channel provided by the runtime and report actual browser replies.
- Keep the action independent of Codex-specific tool registration.
- Require an explicit target asset path on every action. The private chat channel selects the browser tab; current page context never replaces the action target.
