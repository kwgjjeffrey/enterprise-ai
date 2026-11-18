# Official table asset publication

The 2026-11-17 history registration exposed a workflow gap: table structure was
hand-authored and deployment was assembled in task-local scripts. Adding an
embedded database migration then selected a backend release and incurred a cold
12m21s Rust build. Passing SQL/browser acceptance did not fix this workflow.

The checked-in entry point is `deploy/aliyun/semantics.py`. It covers existing
business tables and already provisioned `ats_visible` query views. User-owned
tables continue to use Builder's existing automatic registration API.

Install the local Python dependency if needed:

```sh
python3 -m pip install -r deploy/aliyun/requirements-semantics.txt
```

Generate a definition from the actual source schema, preserving reviewed meaning:

```sh
python3 deploy/aliyun/semantics.py generate \
  --host aliyun-server-2g --database recruitment \
  --schema public --table application_stage_changes \
  --asset recruitment/tables/application_stage_changes \
  --existing semantic-assets/recruitment/tables/application_stage_changes.yaml \
  --output semantic-assets/recruitment/tables/application_stage_changes.yaml
```

For a new asset omit `--existing`, supply `--description`, and complete remaining
TODO descriptions. Names, native SQL types, order and declared source nullability
come from PostgreSQL. Nullable history fields and unknown historical times must
retain their meaning. A view's declared nullability can be less restrictive than
its underlying table; publishing checks query names/types rather than pretending
to prove stronger nullability from a view.

```sh
python3 deploy/aliyun/semantics.py check --host aliyun-server-2g \
  semantic-assets/recruitment/tables/application_stage_changes.yaml
```

Missing query views, security barriers or reader grants stop this route. Their
policy cannot be inferred from a schema. Resolve them as separately reviewed
schema/access work; an embedded migration can genuinely require a backend build.
This publisher does not execute arbitrary DDL or grant access to physical tables.

Commit the selected definitions, then plan and publish exactly those assets:

```sh
python3 deploy/aliyun/semantics.py plan --host aliyun-server-2g \
  --asset recruitment/tables/application_stage_changes \
  --asset recruitment/tables/application_status_changes \
  --output /tmp/ats-semantics-plan.json
python3 deploy/aliyun/semantics.py publish --host aliyun-server-2g \
  --asset recruitment/tables/application_stage_changes \
  --asset recruitment/tables/application_status_changes \
  --plan /tmp/ats-semantics-plan.json
```

The plan reports prerequisites, changed bytes, no-op status, zero builds and the
only potential restart (`semantics.service`). A stale source or active-release
change requires a fresh plan. The publisher overlays selected committed files on
the current release, reuses its executable/browser, validates the entire candidate,
backs up the Semantics database and uses `activate-semantics.sh`. Official import
preserves runtime user assets. Its receipt compares ATS PID/release, both binaries,
both frontend entries and Runner before/after. It never restarts Recruitment.

After publication, use the installed Skill to discover both tables and execute
semantic SQL; open their Schema/Data/Definition panels through the real API and
reload. Create a fresh plan and publish it again: unchanged assets must return a
no-op without staging or restarting. Keep these observations with regression and
production evidence. A successful metadata release does not prove missing business
history exists or repair historical coverage.

For isolated checks use `--database-url-env ATS_TEST_DATABASE_URL` without `--host`.
Database URLs remain in the environment, not CLI arguments or receipts.

## Verified walkthrough (2026-11-18, Asia/Shanghai)

Both Application history definitions were regenerated from production PostgreSQL,
retaining reviewed meanings and adding source nullability. The scoped Dev Suite
case passed 25 assertions against a real isolated database, including deliberate
schema/access failures and fixture cleanup. Its first URL parsing failure remains
in Run `20261117T155944Z-64d47429`; the repair passed in round 2.

The committed publisher then deployed both definitions in 8.95 seconds with no
builds. ATS release/PID, both binaries, both browser entries and Runner were
unchanged. Only Semantics restarted. A stale plan was rejected, and a fresh replay
returned no-op in 1.85 seconds with unchanged Semantics PID and release count.
Authenticated native discovery/SQL, both table browser previews/definitions/reloads,
and a pre-existing runtime user table query passed. Temporary browser credentials
were revoked. See
[`semantic-tooling-2026-11-18.json`](../packaging/verification/semantic-tooling-2026-11-18.json)
for receipts and the exact scope; these timings describe this walkthrough.

## Mixed feature metadata

`plan`/`publish` also accept explicit official `recruitment/…` page and HTTP function assets. This lets a feature publish its generated pages, APIs and table definitions in one preserved snapshot and one Semantics restart. Selected sources must be committed. Table assets still require the live protected-view/schema/grant checks; page/function assets must declare the established Recruitment target and correct invocation kind. The existing Semantics binary validates the entire candidate catalog before activation. `generate` and standalone `check` remain table-specific. No business request is executed by metadata publication.
