# User builder

- The root is the module router only. Page scripts, templates and packaged SDK belong in page/; table import scripts and dependencies belong in table/. Keep one guide per module in its SKILL.md; do not leave duplicate root guides or implementation wrappers.
- Keep local project location user-selectable. Build locally; upload and activate only via action.function through the authenticated daemon.
- Share the canonical page-runtime/contracts SDK in packaged artifacts. Do not hand-maintain a second execution or publication schema.
- Starter control copies retain their source manifest. Do not upload credentials, node_modules, source working copies or server code.
