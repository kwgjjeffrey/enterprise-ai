# Metadata browser

- This is the standalone, generic Semantics frontend. It must not import ATS frontend code or business models.
- Use Omni Builder `Button`, `Input`, `Tabs` and `Accordion` copied with provenance under `src/components/omni/`. The resource tree uses the maintained `@rc-component/tree` library because the inspected Omni page/common component library supplies no file tree with expansion, selection and keyboard navigation.
- Metadata remains read-only. The current URL owns `asset` and `mode`; human navigation and observed selection share that state. Do not keep another Agent-only selection.
- Use the existing application auth through `/ui/auth/login`, its configured authorization URL and the same PKCE/token endpoints used by agents. Never ask users for tokens. Only call the same-origin `/ui/api` read adapter; the browser holds an opaque HttpOnly session cookie, and credentials/refresh rotation stay on the server. Every read verifies the original issuer and resource grants.
- Before build, component provenance, inventory and forbidden-control checks must pass. Inspect changes before `npm run audit:components`; that command records hashes, not browser acceptance.
- Run typecheck, tests and build. Verify the real catalog, folder expansion, file selection, search/clear, preview/source, keyboard, history/reload, errors, expired/revoked access and narrow layout in a browser. Deploy `dist/` as `web/` next to the service binary, keeping the activated metadata unchanged for a UI-only release.
