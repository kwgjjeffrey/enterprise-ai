# Application channel source

Channel source is an Application dimension. Talent has no channel field. Settings → Channel sources (`/settings/channel-sources`) manages the shared tree. The existing Omni Builder `f.tree` / `AutoInput.TreeSelect` is reused, including search, expansion, keyboard, Escape and focus restoration. Department and Channel source use the same authenticated hierarchy option adapter; no second picker or Agent-only selection state exists.

`workspace_settings['channel_sources']` stores `{revision,nodes}`. Each node has a UUID, name, parentId, root-to-self fullPath, full display label and optional protected systemKey. Writes validate sibling names, parent existence, cycles, 20 levels and 1000 nodes. Concurrent editors must reload after a revision conflict. Defaults `talent_pool` and `other_job` resolve by immutable systemKey, even after rename/move; those two nodes cannot be deleted. Other referenced nodes and parents with children cannot be deleted either.

`applications.channel_source` stores the canonical JSONB snapshot `{id,name,label,fullPath}`. Application writes lock configuration for SHARE; configuration changes hold UPDATE while repairing affected snapshots and descendant paths. The client supplies a UUID, never a trusted snapshot. Manual changes use Application.updatedAt for optimistic concurrency and retain stage/history.

Creating an Application accepts channelSourceId and optional sourceApplicationId. The selected **view** determines the default: no selected Application means Talent pool, even when that Talent already has other Applications; a selected Application means Other job. Explicit source selection overrides either default. The source Application must belong to the same Talent and be accessible to the caller. Both Add to job and Job-side Add candidate expose the shared tree field. New Talent plus Job creation uses Talent pool. Existing records remain NULL/Unassigned; no historical attribution is guessed.

The ordinary system view `ats_visible.application_funnel_events` adds channel_source_id, channel_source_label and channel_source_path without changing event facts. `ats_visible.channel_sources` exposes shared configuration choices, including parent nodes with no directly attributed Applications. Both views are official table semantics. The report groups by the selected node and filters ancestors using JSONB containment:

```sql
channel_source_path @> '["selected-node-uuid"]'::jsonb
```

There is no read-time recursive tree traversal. A GIN expression index also supports direct Application path queries. This does not claim every branch of the combined event projection necessarily uses that index. Current source corrections and hierarchy moves restate channel attribution, consistently with existing current Job/owner dimensions; event times and metric counting rules remain unchanged.

Builder metric dimensions support an optional pathColumn and optional SQL choices source with value/label columns. Choices, totals, groups, members and event evidence remain in one authorized SQL statement/snapshot. Business source SQL stays in page.viz.ts. This capability lives in Builder components, with no Viz dependency added to Page Runtime.

Production release: `channels-568d17d`; report build `a4f75506-c54c-4031-945d-58fe6b7d4d96`; signed bundle 0.2.38 / Skill 0.2.37 / unchanged native 0.2.16. See `packaging/verification/channel-sources-2026-11-18.json` for source provenance and actual acceptance.
