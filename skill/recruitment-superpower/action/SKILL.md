# Actions

Execute a known page, function or table capability with the user's application identity. When the asset is unknown, first use Semantics search and view. All three CLIs reuse the same daemon lifecycle and authorized execution path.

## Page

```sh
"${RECRUITMENT_PYTHON:-python3}" "${RECRUITMENT_SKILL_DIR:-$HOME/.agents/skills/recruitment-superpower}/action/invoke_a_page.py" recruitment/talent --params '{"availability":"open"}'
"${RECRUITMENT_PYTHON:-python3}" "${RECRUITMENT_SKILL_DIR:-$HOME/.agents/skills/recruitment-superpower}/action/invoke_a_page.py" recruitment/talent
```

Every call requires `asset_path`. The conversation connection chooses the browser tab; the explicit asset chooses the target page. The action navigates when needed, then applies parameters or reads current state. Changed parameters merge into the target's existing state if it is open; otherwise they apply to its initial state. An empty string or null clears a filter. Results contain target asset, view, actual parameters and loaded result. If the original tab is disconnected, reconnect it before retrying; another tab is never selected automatically.

## Function

```sh
"${RECRUITMENT_PYTHON:-python3}" "${RECRUITMENT_SKILL_DIR:-$HOME/.agents/skills/recruitment-superpower}/action/call_a_function.py" recruitment/api/jobs/list --params '{"status":"open"}'
```

Supply the function asset and a JSON object matching its input schema. Semantics resolves method, URL and parameter locations; the daemon injects authorization and executes the HTTP request. The function description and `effect` explain whether it reads or changes data. The returned dictionary contains `ok`, HTTP `status` and `data`.

## SQL

```sh
"${RECRUITMENT_PYTHON:-python3}" "${RECRUITMENT_SKILL_DIR:-$HOME/.agents/skills/recruitment-superpower}/action/run_sql.py" 'SELECT name, location FROM "recruitment/tables/talent" LIMIT 10'
```

Use quoted table asset paths discovered through Semantics. Supply one SELECT query against one data source. Semantics parses and resolves table objects; the application SQL API enforces exposed objects, allowed functions, a read-only transaction, timeout and row limit. Results contain `data.rows`, `data.rowCount` and `data.truncated`. Narrow a truncated query. Errors are not successful empty results.

## Python use

Import `invoke(asset_path, params=None)`, `call(asset_path, params=None)` or `run(sql)` from the corresponding scripts. Each returns the same structured dictionary synchronously. Requests share automatic startup and authentication. After an interrupted write request, inspect the business result before deciding whether to repeat it.
