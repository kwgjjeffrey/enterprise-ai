# Frontend

- Build pages under `src/features/` with React Router, TypeScript and the installed shadcn components under `src/components/ui/`.
- Keep page identity, typed parameters and result shapes in each feature's `schema.ts`. Schema-driven controls, URL state and Agent calls share accept/provide. Generate page metadata with `npm run derive`; never maintain an independent YAML contract.
- Use standard shadcn controls and accessible native interactions; apply design tokens and layout in the stylesheet. Keep copy in English for now.
- Run `npm run typecheck` and `npm run build`. Verify changes in a browser at desktop and narrow widths.

- Keep browser tab routing, explicit target asset identity, and page state independent. Page actions can navigate to a registered asset before applying parameters. Never infer the target from the mounted handler.
