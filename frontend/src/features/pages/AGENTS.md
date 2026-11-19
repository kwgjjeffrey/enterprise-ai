# Portable MF pages

- Embed the independent runner; do not build another page implementation or Agent state.
- Reuse the originating ATS tab's page bridge. Check the frame window, origin and asset on every message and dispose pending replies on navigation.

- Runner `page.params.query` is a serialized query string, never a pathname. Keep the host asset pathname, conversation hash and iframe document stable for parameter-only updates. Verify embedded control interactions (including sorting, filtering and clearing), zero document navigations, and reload of the accepted query; standalone-only checks do not cover this adapter.
