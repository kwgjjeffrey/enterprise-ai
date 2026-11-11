# Page actions

Use an action to complete the request against the current page or a known page asset. The script returns the actual browser result to the Agent.

For a request about the current page, invoke it directly. For a known asset, pass its path. When the asset is not yet known, first use Semantics search and view.

```sh
"${RECRUITMENT_PYTHON:-python3}" "${RECRUITMENT_SKILL_DIR:-$HOME/.agents/skills/recruitment-superpower}/action/invoke_a_page.py" --params '{"location":"London, UK","availability":"open"}'
"${RECRUITMENT_PYTHON:-python3}" "${RECRUITMENT_SKILL_DIR:-$HOME/.agents/skills/recruitment-superpower}/action/invoke_a_page.py" root/ats/talent --params '{"location":"London, UK","availability":"open"}'
```

Changed parameters are merged into the current filters. Omit `--params` to read the page, including manual edits. Clear a filter by setting it to an empty string or null.

```sh
"${RECRUITMENT_PYTHON:-python3}" "${RECRUITMENT_SKILL_DIR:-$HOME/.agents/skills/recruitment-superpower}/action/invoke_a_page.py"
"${RECRUITMENT_PYTHON:-python3}" "${RECRUITMENT_SKILL_DIR:-$HOME/.agents/skills/recruitment-superpower}/action/invoke_a_page.py" --params '{"location":""}'
```

The daemon supplies the per-chat channel. Results are JSON with `ok`, the actual asset path, applied parameters, page number, match count and visible row count. If the page is unavailable, open the Talent list in the tab with this conversation. After a timeout, read the page state before retrying.
