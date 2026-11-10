---
name: ats-workspace
description: Read or change the Talent list currently open beside the ATS assistant, including search, filters, pagination and the actual match count.
---

Use the bundled Python CLI from this Skill directory when the user wants to operate on the current workspace.

- Run `python3 scripts/semantics.py search 'Talent'` to find a page asset and `python3 scripts/semantics.py view root/ats/talent` to read its view and parameter definitions. Resolve the script paths relative to this Skill, since the chat shell runs from the ATS artifacts directory.
- Run `python3 scripts/invoke_a_page.py root/ats/talent --params '{"location":"London, UK","availability":"open"}'` to update the active view. Omit `--params` to read the current page. The daemon provides the per-tab connection to this CLI.
- Use the returned page state to report what actually loaded. If the page is unavailable, ask the user to open the requested page in the tab with the conversation.

Page actions can set filters and read results. They do not submit recruiting changes.

From a normal terminal, run `sh setup.sh` from this Skill directory to open ATS and start its local daemon. Add `--update` to fast-forward the ATS checkout from its tracked Git upstream before starting.
