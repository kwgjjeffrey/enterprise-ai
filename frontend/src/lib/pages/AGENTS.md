# Schema-driven pages

- Feature `schema.ts` files are the authoring source for page identity, invocation, params, returns and UI hints. Keep declarations pure data and free of React/platform dependencies.
- `accept()` validates atomic parameter changes from controls and Agent requests. `provide()` projects only declared fields from the actual loaded data and validates the result. Do not add a separate Agent-only state or API path.
- `PageFilters` renders shadcn controls from the same params. URL state remains shareable. Preserve the chat hash when applying changes.
- `npm run derive` generates complete page YAML for Semantics; `npm run check:semantics` rejects drift. Never derive frontend contracts from YAML or manually edit generated page assets.
- Test parameter resets, unknown/invalid inputs, output projection and explicit asset/view routing when changing the contract machinery.
- Every business screen, nested tab and record editor belongs to a declared view. Routes are composed from those declarations, including aliases and fixed tab/editor navigation.
- `usePageForm` owns the visible draft. Manual controls and Agent changes share validation, business-dependent defaults and explicit action handlers. Filling never submits implicitly; action results identify the persisted record.
- Keep record locators in path/query, form fields in memory, and dynamic choices in observed `options`. A request for one note/activity/task must not bind to a different editor on the same path.
