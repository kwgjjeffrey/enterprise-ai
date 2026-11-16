# Schema-driven pages

- Pure schema, publication and accept/provide implementations live in `page-runtime/contracts/` and are re-exported here. ATS, the standalone runner and packaged Builder SDK consume that same source.

- Feature `schema.ts` files are the authoring source for page identity, invocation, params, returns and UI hints. Keep declarations pure data and free of React/platform dependencies.
- `accept()` validates atomic parameter changes from controls and Agent requests. `provide()` projects only declared fields from the actual loaded data and validates the result. Do not add a separate Agent-only state or API path.
- Nested JSON object patches retain omitted fields; arrays replace the complete array. Invalid nested fields reject the entire patch without mutating the previous draft. Never require a summary-only edit to reconstruct unrelated resume sections.
- `PageFilters` renders shadcn controls from the same params. URL state remains shareable. Preserve the chat hash when applying changes.
- `npm run derive` generates complete page YAML for Semantics; `npm run check:semantics` rejects drift. Never derive frontend contracts from YAML or manually edit generated page assets.
- Test parameter resets, unknown/invalid inputs, output projection and explicit asset/view routing when changing the contract machinery.
- Each independently addressable screen has its own page schema. Runtime surfaces stay private. Published page sections are selected with the section parameter; controlled write forms publish as separate page identities. Routes are composed from those declarations, including aliases and fixed tab/editor navigation.
- `usePageForm` owns the visible draft. Manual controls and Agent changes share validation, business-dependent defaults and explicit action handlers. Filling never submits implicitly; action results identify the persisted record.
- Keep record locators in path/query, form fields in memory, and dynamic choices in observed `options`. A request for one note/activity/task must not bind to a different editor on the same path.

- Publish business field maps through `publication.ts`, never dump the execution JSON Schema. Keep runtime regex/default/length/required constraints private. View declarations have a stable name and business description; do not add display names/groups or embed generic CLI usage. Publish no display names or output types. Page sections have no separate asset paths; output meanings use actual flat result paths. Dynamic choices must explain an executable invoke read. Public returns come from `observationSchema`/`observe` and must match the actual surface, not a backend detail DTO. Read state and executed action results are distinct; do not attach stale state to an executed response.
- `check:semantics` independently audits generated YAML and is a required build gate. Inspect the files themselves for misleading descriptions, unsupported fields and broken choice sources; passing structural validation does not establish business correctness.
