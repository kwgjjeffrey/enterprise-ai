# Frontend

- Build pages under `src/features/` with React Router, TypeScript and the installed shadcn components under `src/components/ui/`.
- Keep page identity, typed parameters and result shapes with each feature. URL-backed state and normal API calls are the page contract. Do not add Omni registration or agent-driven page behavior before Semantics is designed.
- Use standard shadcn controls and accessible native interactions; apply design tokens and layout in the stylesheet. Keep copy in English for now.
- Run `npm run typecheck` and `npm run build`. Verify changes in a browser at desktop and narrow widths.
