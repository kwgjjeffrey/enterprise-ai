# Talent pages

- `page-contract.ts` defines the list and detail routes and URL parameters. Search, filters and pagination are shareable; preserve them on the return from a profile.
- `api.ts` describes the Talent HTTP response shapes and cancels superseded loads. Never use fixture data as a fallback for a failed API request.
- Use shadcn controls for tables, filters and cards, and keep keyboard access and loading, empty and error states intact.
