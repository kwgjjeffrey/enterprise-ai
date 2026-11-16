# Portable MF pages

- Embed the independent runner; do not build another page implementation or Agent state.
- Reuse the originating ATS tab's page bridge. Check the frame window, origin and asset on every message and dispose pending replies on navigation.
