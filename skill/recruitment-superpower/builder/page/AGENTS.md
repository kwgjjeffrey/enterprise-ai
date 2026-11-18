# Builder module

Follow ../AGENTS.md. Consumer instructions live in SKILL.md without frontmatter; commands use the registered Superpower entry and authenticated daemon.

- Own page compilation, publication and verification here, including build_page.py, page_project.py and templates/. Packaging adds canonical page-runtime/contracts to this module's sdk/; never maintain another contract implementation.

- Standard component sources belong in components/ and build/check implementation in tooling/. Templates contain business examples only; do not maintain duplicate component or SDK implementations there.
- Generate a portable pinned dependency archive from those sources and the canonical SDK. No absolute checkout/installed-skill paths or Runner implementation enter a consumer project. Preserve existing source-copy projects.
- Viz owns its existing SQL API client, request lifecycle and observation wiring. Page authors declare SQL/channels; do not reintroduce a page-owned host adapter or query callback.

- Metric reports own their SQL, bounded aggregation/detail queries, live choices and observation inside Builder components. Keep business SQL/metrics in the page template; do not put viz into Page Runtime. Counts and drilldown must use identical authorization, filters and distinct-entity rules. Order activity sequences over complete history before applying reporting windows. Preserve unknown historical event times instead of inferring them from object updates.

- Report date intervals use the actual Omni `ui/daterange.tsx` mother and its custom inclusive range protocol, not only a preset Select. Inspect the installed component source, since the common-components overview does not enumerate every widget. Preserve standard calendar/overlay behavior and one accept/provide value. Keep report filters compact on one row and put totals in the matrix Sum row unless the user asks for separate cards.

- Metric matrices use real AG Grid Community Infinite Row Model with bounded SQL blocks and cache invalidation on refresh/filter/group/sort changes. Do not add a separate matrix Previous/Next pager or cache completed blocks in a second data layer. Native pinned header/Sum surfaces must be opaque, including while scrolling; preserve the canonical Agent parameters and SQL drilldowns.
- Canonical Page sort parameters are authoritative. Grid requests may be queued from an older column model; never copy their sort model back over an accepted Agent patch. Verify switching metrics through the native Agent as well as header sorting and reload.
