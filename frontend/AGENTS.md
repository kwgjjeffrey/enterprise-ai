# Frontend

- Build pages under `src/features/` with React Router, TypeScript and the installed shadcn components under `src/components/ui/`.
- Keep page identity, typed parameters and result shapes in each feature's `schema.ts`. Schema-driven controls, URL state and Agent calls share accept/provide. Generate page metadata with `npm run derive`; never maintain an independent YAML contract.
- First check omni-builder for a suitable semantic component. Prefer it when suitable; otherwise use mature library components such as installed shadcn, with a documented reason. Do not hand-build existing generic controls. Library selection must preserve business field semantics. Keep source provenance and a single schema/accept/provide state. Apply design tokens in the stylesheet; keep copy in English.
- Run `npm run typecheck` and `npm run build`. Verify changes in a browser at desktop and narrow widths.

- Keep browser tab routing, explicit target asset identity, and page state independent. Page actions can navigate to a registered asset before applying parameters. Never infer the target from the mounted handler.

## Component selection and acceptance

- Read the root UI component contract before touching any control. Reuse suitable shared adapters; first evaluate Omni, then established libraries. Do not add a page-specific picker or duplicate existing generic control behavior in `features/`.
- Never use business `<input type="date|time|datetime-local|month">`, CSS to disguise browser picker indicators, manually calculated calendar/month grids, or hand-built listbox/dialog behavior. Use a suitable existing component backed by a mature calendar/select/overlay library; Omni origin is preferred, not mandatory.
- Before implementing, list all consumers of the shared component. Inspect the actual source, not just its name or documentation. Report missing capability honestly and fix the shared path.
- Run component-source checks, semantic derivation, typecheck and build. In a browser against the real API, expand each changed control at desktop and narrow widths; verify selection, keyboard, Escape/focus return, clear/Present where relevant, validation, disabled states, save and reload. Record the exact component, route and result in the component audit. Verify the deployed version before handoff.
