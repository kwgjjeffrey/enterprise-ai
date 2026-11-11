---
name: recruitment-superpower
description: Fulfil recruiting requests by discovering data assets and executing page actions, or act directly on the user's current page or a specified asset.
---

Use the recruiting application's data assets to complete the user's request and report the actual result.

## Happy path

**The request needs an asset to be found.** Search for suitable assets, inspect a matching asset's definition with view, then execute the appropriate action using its declared parameters.

```sh
"${RECRUITMENT_PYTHON:-python3}" "${RECRUITMENT_SKILL_DIR:-$HOME/.agents/skills/recruitment-superpower}/semantics/search_semantics_assets.py" 'Talent'
"${RECRUITMENT_PYTHON:-python3}" "${RECRUITMENT_SKILL_DIR:-$HOME/.agents/skills/recruitment-superpower}/semantics/view_semantics_asset.py" root/ats/talent
"${RECRUITMENT_PYTHON:-python3}" "${RECRUITMENT_SKILL_DIR:-$HOME/.agents/skills/recruitment-superpower}/action/invoke_a_page.py" root/ats/talent --params '{"location":"London, UK","availability":"open"}'
```

Search returns asset paths and descriptions. View returns the views, writable parameters and result definitions. The action returns the browser's actual applied parameters and loaded result, including the total count.

**The user identifies the current page or a specific asset.** Execute its action directly. For the current page, omit the asset path. Omit `--params` to read its current state, including manual changes.

```sh
"${RECRUITMENT_PYTHON:-python3}" "${RECRUITMENT_SKILL_DIR:-$HOME/.agents/skills/recruitment-superpower}/action/invoke_a_page.py" --params '{"location":"London, UK","availability":"open"}'
"${RECRUITMENT_PYTHON:-python3}" "${RECRUITMENT_SKILL_DIR:-$HOME/.agents/skills/recruitment-superpower}/action/invoke_a_page.py"
```

Use [Semantics](semantics/SKILL.md) and [Page actions](action/SKILL.md) for additional input and result details.

## Prerequisite check

The quoted commands use the installed Skill path and work from any working directory. Use `RECRUITMENT_PYTHON` for the bundled CLIs when it is present; the installer resolves the real interpreter before the Agent enters its sandbox. Inside ATS, the runtime supplies `RECRUITMENT_SKILL_DIR` for the active release; other agents use the standard installed path. In an ATS chat, the runtime supplies the installed Skill directory and private page channel. If either is unavailable, use [Setup](setup/SKILL.md) to check the installation and connect the runtime. Setup also owns install, update, rollback and opening the recruiting application.

## Other outcomes

An action with `ok: false` is a failure. If the page is unavailable, ask the user to open that page in the tab with the conversation. If the action times out, read its actual state before retrying. Report success from the action's returned state.

The current release provides Talent list page actions. Component version and update details are under [Release](release/SKILL.md).
