# Application funnel

The user-owned Page is authored in `.trial/application-funnel` during validation. Its reviewed source is retained as the Builder's `templates/funnel`; formal code never imports `.trial`. `page.viz.ts` owns SQL, dimension columns, metric keys and business descriptions. Standard Builder schema/build/publication remains the only Page mechanism.

## Facts and clocks

`ats_visible.application_funnel_events` is a security-barrier live projection of visible Applications and their recorded recruiting activities. Its semantic asset is `recruitment/tables/application_funnel_events`. It exposes application/talent/job/current owner context and the qualifying activity ID, event clock, result and actual interview number. It neither owns business writes nor creates a cache. Evaluation requests are also independently registered as `resume_evaluation_tasks`.

| Metric | Qualifying fact | Event clock |
| --- | --- | --- |
| New Application | Application creation | Application `created_at` |
| Evaluation Arranged | Evaluation request, including later withdrawn requests; reviewers deduplicate by Application | Task `created_at` |
| Evaluation Passed | Any current Yes evaluation; a positive recommendation, not a final application decision | Result submission `created_at` |
| Test Arranged | Test record created; does not prove an invitation was delivered | Test `created_at` |
| Test Completed | Current Passed or Failed Test | New `completed_at`, when completion was recorded |
| Interview Round 1–4 Completed | Completed arrangement with feedback, ordered across the complete Application interview history | Feedback `occurred_at` |
| Interview Round 1–4 Passed | Corresponding completed interview with Yes or Strong yes | Feedback `occurred_at` |
| Interview Round 5+ Completed / Passed | Same rules for every completed interview numbered at least five | Feedback `occurred_at` |

Every metric counts distinct Applications. Multiple activities remain individually inspectable. Cancelled arrangements do not consume a round. Ties use arrangement ID. Round numbering happens before date filtering. Optional/skipped steps and direct results mean counts are not necessarily decreasing; adjacent activity counts do not establish a conversion rate.

Test completion is nullable. Pending creation has no completion date; completing records server time; editing a final result preserves it; reopening to Pending clears it; completing again records a new date. Existing completed rows remain unknown, including after editing notes. The report supplies an explicit all-dates unknown-time drilldown instead of inventing dates from object creation/update clocks. Historical data removed by earlier domain resets cannot be reconstructed.

## Dimensions and drilldown

Activity time answers what happened in a calendar window. New application cohort selects Applications by creation window and follows all current qualifying progress through now, including known-unknown completed Tests. Period uses the standard calendar range picker, with inclusive custom start/end dates and quick presets. Windows and day/week/month grouping use Asia/Shanghai or UTC. Filters occupy one compact row; time grain and zone live in More options. The table pins a Sum row under its headings, and every total remains clickable. Job and owner are current attribution; historical owner snapshots are not available. Corrections, deletions and reopened Tests restate the live report. Offers and department grouping are outside this report's current scope; department configuration/jobs were delivered separately.

Builder `MetricReport` compiles a single SELECT for totals, grouped counts, contributing Applications and qualifying activities. All use the same authorized source, predicates, distinct entity rule and statement snapshot. Group/member/activity pages are bounded to 25/25/20. Actual choices and returned values share the Page `accept`/`provide` contract with the human UI and Agent. The existing SQL API remains read-only and retains its row cap and timeout. No new Page Runtime capability is required.

A wide analytics table is deliberately deferred. The event-shaped live view is sufficient at the observed scale and preserves drilldown lineage. Add a materialized view/cache only after measuring query cost and deciding refresh, correction/deletion handling, permission scoping and reconciliation against the source view. Preserve event IDs and entity IDs so cached counts can still explain their members.

## Acceptance

Use the installed Agent Dev Suite with `regression_test/funnel.config.yaml`, whose loopback API/fixture/Semantics ports are isolated from ordinary domain regression. The SQL case covers all 15 metrics, complete-history numbering, cohort/activity time, unknown clocks, pagination, permissions and assignment revocation. The GUI case clicks every metric, checks grouped cells and both pagination levels, real Agent operations, actual SQL/network failure recovery, keyboard/Escape/focus, 390px width, reload and ATS embedding. Both own and clean their fixtures. Assessment GUI is included because the API now persists completion time. Production acceptance uses the published user Page and real API; evidence is recorded in `packaging/verification/application-funnel-2026-11-18.json`.

## Matrix order and heat scale

Every metric header cycles descending, ascending, then default order over the complete filtered groups before pagination. The SQL adds a stable group-key tie-breaker. Sum is independent of order. Each column's largest group supplies its heat scale; maxima include groups on other pages and exclude Sum. Equal values therefore retain their color across pages, and all-zero columns remain neutral. Group labels use a wider single-line ellipsis cell with the standard Omni Radix Tooltip. The table is Builder AutoTable with bounded server pagination, not AG Grid.

The event view is already a system `type: table` semantic asset at `recruitment/tables/application_funnel_events`, bound to `ats_visible.application_funnel_events`. It is not a user-owned table or page-local temporary relation. A future persistent materialization must retain the asset's fields and query-time Application visibility. Cache shared business facts below the authorization projection, rather than freezing one account's visible rows as public data. Refresh/correction handling remains a separate design decision.
