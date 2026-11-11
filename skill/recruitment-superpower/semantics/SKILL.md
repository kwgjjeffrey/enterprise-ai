# Semantics

Find a recruiting page and read its declared parameters before changing it. The installed semantic assets describe the same fields used by the frontend.

Run `python3 semantics/search_semantics_assets.py 'Talent'` to find the Talent page. Run `python3 semantics/view_semantics_asset.py root/ats/talent` to inspect its default view, writable filters and returned state.

Search returns matching asset paths and descriptions. View returns one asset's full definition. Both commands are read-only and print JSON. An unknown asset exits with an error.
