# Frontend

- Build pages under `src/features/` with React Router, TypeScript and the installed shadcn components under `src/components/ui/`.
- Keep page identity, typed parameters and result shapes with each feature. URL-backed state and normal API calls are the page contract. The Talent list bridge reuses the normal page state and API.
- Use standard shadcn controls and accessible native interactions; apply design tokens and layout in the stylesheet. Keep copy in English for now.
- Run `npm run typecheck` and `npm run build`. Verify changes in a browser at desktop and narrow widths.

- Keep browser tab routing, explicit target asset identity, and page state independent. Page actions can navigate to a registered asset before applying parameters. Never infer the target from the mounted handler.
