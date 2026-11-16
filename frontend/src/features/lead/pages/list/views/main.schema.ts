/** The live page/form contract; UI and Agent bindings consume this same declaration. */
import type {PageView} from "@/lib/pages/schema";
import {object} from "@/lib/pages/fields";
import {leadListRecord} from "@/features/lead/record.schema";
export const surface = {
  "description": "Search leads and filter open or converted leads. Read the editable grid rows.",
  "query": ["q", "status"],
  "params": object("Lead filters.", {
    "q": {
      "type": "string",
      "description": "Search leads.",
      "default": "",
      "maxLength": 120,
      "ui": {"label": "Search leads", "widget": "search", "placeholder": "Search leads…"}
    },
    "status": {
      "type": ["string", "null"],
      "description": "Lead conversion status.",
      "enum": [null, "open", "converted"],
      "default": null,
      "ui": {"label": "Status", "widget": "select", "labels": {"open": "Open", "converted": "Converted"}}
    }
  }, []),
  "returns": object("Loaded grid rows.", {
    "items": {"type": "array", "description": "Rows displayed in the editable grid.", "items": leadListRecord},
    "total": {"type": "integer", "description": "Matching rows."},
    "visibleCount": {"type": "integer", "description": "Displayed rows."}
  }, ["items", "total", "visibleCount"])
} satisfies PageView;
