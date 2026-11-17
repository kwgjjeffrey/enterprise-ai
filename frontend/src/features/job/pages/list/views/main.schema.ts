/** The live page/form contract; UI and Agent bindings consume this same declaration. */
import type {PageView} from "@/lib/pages/schema";
import {object} from "@/lib/pages/fields";
import {departmentField,departmentSnapshot} from "@/features/settings/department.schema";
export const surface = {
  "description": "Search positions and filter draft, open or closed jobs. Read the actual loaded jobs. Parameters update current filters; null resets a filter.",
  "params": object("Job list filters.", {
    departmentId:departmentField(),
    "q": {
      "type": "string",
      "description": "Search job title, department and location.",
      "maxLength": 120,
      "default": "",
      "ui": {"label": "Search jobs", "widget": "search", "placeholder": "Search jobs…"}
    },
    "status": {
      "type": ["string", "null"],
      "description": "Internal recruiting status. Null clears this filter.",
      "enum": [null, "draft", "open", "closed"],
      "default": null,
      "ui": {"label": "Status", "widget": "select", "labels": {"draft": "Draft", "open": "Open", "closed": "Closed"}}
    }
  }, []),
  "returns": object("Jobs loaded by the current list query.", {
    "total": {"type": "integer", "description": "Number of matching jobs."},
    "visibleCount": {"type": "integer", "description": "Number of rows displayed."},
    "items": {
      "type": "array",
      "description": "Loaded job rows in table order.",
      "items": object("Job shown in the list.", {
        "id": {"type": "string", "description": "Job identifier."},
        "title": {"type": "string", "description": "Job title."},
        "department": {"type": "string", "description": "Hiring department."},
        departmentId:departmentField(),departmentRef:departmentSnapshot,
        "location": {"type": "string", "description": "Work location."},
        "employmentType": {"type": "string", "description": "Employment type."},
        "status": {"type": "string", "description": "Internal recruiting status.", "enum": ["draft", "open", "closed"]}
      }, ["id", "title", "department", "departmentId","departmentRef","location", "employmentType", "status"])
    }
  }, ["total", "visibleCount", "items"])
} satisfies PageView;
