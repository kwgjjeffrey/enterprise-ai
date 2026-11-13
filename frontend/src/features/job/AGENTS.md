# Job pages

- Keep search and status filters in the URL. Use the Job API as the source of truth for job definitions and their internal status.
- Declare the exposed list view in `schema.ts`; derive metadata from it and use the shared schema-driven filters and page observation.
- Reuse the shared workflow controls. Verify creating, browsing and editing jobs in the browser.
