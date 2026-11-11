---
name: recruitment-superpower
description: Fulfil recruiting requests by discovering data assets with search and view, then executing actions against an explicitly identified page asset.
---

Use recruiting data assets to complete the user's request and report the actual result. Run bundled Python CLIs with `${RECRUITMENT_PYTHON:-python3}` and the installed Skill path shown below, from any working directory.

## Happy path

**The request needs an asset to be found.** Search for suitable assets, inspect a matching asset's definition with view, then execute its action using the declared parameters.

```sh
"${RECRUITMENT_PYTHON:-python3}" "${RECRUITMENT_SKILL_DIR:-$HOME/.agents/skills/recruitment-superpower}/semantics/search_semantics_assets.py" 'Talent'
"${RECRUITMENT_PYTHON:-python3}" "${RECRUITMENT_SKILL_DIR:-$HOME/.agents/skills/recruitment-superpower}/semantics/view_semantics_asset.py" root/ats/talent
"${RECRUITMENT_PYTHON:-python3}" "${RECRUITMENT_SKILL_DIR:-$HOME/.agents/skills/recruitment-superpower}/action/invoke_a_page.py" root/ats/talent --params '{"location":"London, UK","availability":"open"}'
```

Search returns asset paths and descriptions. View describes each asset's views, parameters and results. Every page action requires an explicit `asset_path`. It opens that asset in the browser tab owning this chat, applies the parameters and returns the actual loaded result. The target can differ from the page currently displayed in that tab.

**The target asset is already identified.** Invoke it directly. Omit `--params` to read the target page's actual state. For example, open the Jobs asset from a Talent page and filter open positions:

```sh
"${RECRUITMENT_PYTHON:-python3}" "${RECRUITMENT_SKILL_DIR:-$HOME/.agents/skills/recruitment-superpower}/action/invoke_a_page.py" root/ats/jobs --params '{"status":"open"}'
"${RECRUITMENT_PYTHON:-python3}" "${RECRUITMENT_SKILL_DIR:-$HOME/.agents/skills/recruitment-superpower}/action/invoke_a_page.py" root/ats/jobs
```

For a request about the current page, identify its asset from the conversation or read `"$ATS_PAGE_BRIDGE/context.json"`. This context records the page when the user sent the message. Pass its `asset_path` explicitly to the same action CLI. If it has no asset identifier, the displayed page is not yet exposed for actions; report that limitation. Use the action's result for live state and counts.

Use [Semantics](semantics/SKILL.md) and [Page actions](action/SKILL.md) for additional inputs and results.

## Prerequisite check

Inside ATS, the runtime supplies `RECRUITMENT_SKILL_DIR`, `RECRUITMENT_PYTHON` and the private per-chat page channel. Other agents use the standard installed Skill path. If the installation or channel is unavailable, use [Setup](setup/SKILL.md) to check the installation and connect the runtime. Setup also owns install, update, rollback and opening the application.

## Other outcomes

An action with `ok: false` is a failure. An unknown asset or invalid parameter fails before navigation. After a timeout, read the explicit target asset's actual state before retrying. Report success from the action's returned state.

This release provides Talent and Job list page actions. Component versions and updates are under [Release](release/SKILL.md).
