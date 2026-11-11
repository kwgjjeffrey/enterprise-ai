# Page actions

Apply Talent filters or read the page in the browser tab that owns this chat. Page actions use the existing page state and report the actual loaded result.

After discovering the page through Semantics, run:

```sh
python3 action/invoke_a_page.py root/ats/talent --params '{"location":"London, UK","availability":"open"}'
```

Changed parameters are merged into the current filters. Omit `--params` to read the current page, including manual edits. The daemon supplies the private per-chat connection to the script. The JSON result includes applied parameters, page number, match count and visible row count.

If the page is unavailable, open the Talent list in the tab with the conversation. If an action times out, read the page state before retrying.
