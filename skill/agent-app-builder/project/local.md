# Private data and jobs

Use an extension for data that belongs on the current device. Use hosted semantic assets for shared records. Keep business logic requiring arbitrary code, files, web requests or a model in a foreground Skill. The common daemon runs declared SQLite operations only.

## Author the extension

1. Edit `local/app.json`. Keep `schemaVersion: 1`, numeric version `X.Y.Z`, a short description and an `operations` map. Start with the generated example or replace all of the following files together.
2. Put schema changes in `local/migrations/001_init.sql`, `002_extra.sql` and so on. Create tables and indexes or add columns with safe defaults. Append files in order. Applied files are immutable. Keep the previous release's queries working.
3. Add a single statement in `local/queries/<operation>.sql` for each declared operation. Use named parameters such as `:sku`. The accepted types are `text`, `integer`, `real` and `boolean`. All parameters are required. A caller supplies JSON values, never SQL or a database path. Declare the minimum callers from `page`, `skill` and `job`. Keep reads within 250 rows and 128 KiB. Use cursors and explicit limits for larger datasets.
4. Each optional `local/jobs/<name>.json` selects a job-authorized write and fixed parameters. Use either `after` naming a foreground write or `everySeconds` from 10 to 604800. Event handlers run once in the changing write's transaction without chaining. Interval jobs require explicit activation and a running, connected daemon. A due job runs once when the host resumes. Check counts and failures with `status`.

Example stock ledger in `local/app.json`

```json
{
  "schemaVersion": 1, "version": "0.1.0", "description": "Inventory on this device",
  "operations": {
    "receive": {"description":"Receive stock","mode":"write","callers":["skill"],"params":{"sku":"text","qty":"integer"}},
    "stock": {"description":"View totals","mode":"read","callers":["page","skill"],"params":{}},
    "recount": {"description":"Rebuild totals","mode":"write","callers":["job"],"params":{}}
  }
}
```

| File under local/ | Contents |
| --- | --- |
| `migrations/001_init.sql` | `CREATE TABLE incoming(sku TEXT, qty INTEGER CHECK(qty>0)); CREATE TABLE inventory(sku TEXT PRIMARY KEY, total INTEGER);` |
| `queries/receive.sql` | `INSERT INTO incoming(sku,qty) VALUES(:sku,:qty)` |
| `queries/stock.sql` | `SELECT sku,total FROM inventory ORDER BY sku LIMIT 100` |
| `queries/recount.sql` | `INSERT OR REPLACE INTO inventory(sku,total) SELECT sku,SUM(qty) FROM incoming GROUP BY sku` |
| `jobs/on_receive.json` | `{"after":"receive","operation":"recount","params":{}}` |
| `jobs/audit.json` | `{"everySeconds":3600,"operation":"recount","params":{}}` |

## Check the same operations from each client

Replace `tests/local.json` with scenarios on fresh in-memory databases. Expect the exact row count and order. Each expected object may omit untested keys.

```json
[{"name":"Receive and count","steps":[
  {"operation":"receive","params":{"sku":"A","qty":2},"expect":{"changes":1}},
  {"operation":"stock","caller":"page","params":{},"expect":{"rows":[{"sku":"A","total":2}]}},
  {"job":"audit","expect":{"jobs":{"audit":{"runs":1}}}}
]}]
```

Run `check`, publish and activate the trusted release. In the generated Skill's `app/` directory run `python3 scripts/invoke_app_operation.py local receive --params '{"sku":"A","qty":2}'`. On the Page use `context.api('local/stock', {})` inside `usePageQuery`. The verified channel is bound to the installed Page, release and account. A change refreshes the same state visible to people and agents. Keep local filters off the URL with `query:[]`. Keep private values out of hosted APIs, links and logs. For a write use an explicit action, never a load or refresh callback.

Use `assets local` or `view local/<publisher>/<app>/<operation>` for the connected user's Skill-callable operations. For standalone extensions use the [management commands](../setup/SKILL.md). Check both a new empty database and an upgrade with existing rows.
