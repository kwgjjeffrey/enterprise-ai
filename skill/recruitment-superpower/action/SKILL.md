# Page actions

Invoke an explicitly identified page asset in the browser tab owning this chat. The target asset can differ from the page currently displayed; the action opens the target when needed and returns its actual loaded result.

When the asset is unknown, use Semantics search and view first. When the target is already identified, invoke it directly. Every call requires `asset_path`.

```sh
"${RECRUITMENT_PYTHON:-python3}" "${RECRUITMENT_SKILL_DIR:-$HOME/.agents/skills/recruitment-superpower}/action/invoke_a_page.py" root/ats/talent --params '{"location":"London, UK","availability":"open"}'
"${RECRUITMENT_PYTHON:-python3}" "${RECRUITMENT_SKILL_DIR:-$HOME/.agents/skills/recruitment-superpower}/action/invoke_a_page.py" root/ats/jobs --params '{"status":"open"}'
```

Parameters update the target page's URL-backed state. If the target is already open, changed fields merge into its current filters. If navigation is required, they apply to the target's initial state. Clear a filter with an empty string or null. Omit `--params` to read the explicit target page, including manual edits if it is open.

```sh
"${RECRUITMENT_PYTHON:-python3}" "${RECRUITMENT_SKILL_DIR:-$HOME/.agents/skills/recruitment-superpower}/action/invoke_a_page.py" root/ats/talent
```

For "the current page", read `"$ATS_PAGE_BRIDGE/context.json"` if its asset is not already known. Context identifies the page at message time; it is not an implicit action target. Pass the identified asset path explicitly. A null asset means the displayed page is not exposed for actions.

Results contain `ok`, the target `asset_path`, `view`, applied `params` and loaded `state`. Talent state includes total matches, page number and visible row count. Job state includes total matches and visible row count. Unknown assets and invalid parameters fail before navigation. After a timeout, read the target's actual state before retrying.
