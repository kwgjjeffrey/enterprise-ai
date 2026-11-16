/** The live page/form contract; UI and Agent bindings consume this same declaration. */
import type {PageView} from "@/lib/pages/schema";
import {object} from "@/lib/pages/fields";
import {applicationListRecord} from "@/features/application/record.schema";
export const surface = {
  "description": "Search candidates or jobs and filter recruiting stage, Talent or Job.",
  "query": ["q", "stage", "talentId", "jobId"],
  "params": object("Application filters.", {
    "q": {
      "type": "string",
      "description": "Search applications.",
      "default": "",
      "maxLength": 120,
      "ui": {"label": "Search applications", "widget": "search", "placeholder": "Search applications…"}
    },
    "stage": {
      "type": ["string", "null"],
      "description": "Application stage.",
      "default": null,
      "enum": [null, "applied", "screening", "assessment", "interview", "offer", "hired", "rejected", "withdrawn"],
      "ui": {
        "label": "Stage",
        "widget": "select",
        "labels": {
          "applied": "Applied",
          "screening": "Screening",
          "assessment": "Assessment",
          "interview": "Interview",
          "offer": "Offer",
          "hired": "Hired",
          "rejected": "Rejected",
          "withdrawn": "Withdrawn"
        }
      }
    },
    "talentId": {
      "type": "string",
      "description": "Talent filter.",
      "default": "",
      "maxLength": 36,
      "ui": {"label": "Talent filter", "widget": "hidden"},
      "semantic": {"reference": "recruitment/talent/detail"},
      "pattern": "^$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
    },
    "jobId": {
      "type": "string",
      "description": "Job filter.",
      "default": "",
      "maxLength": 36,
      "ui": {"label": "Job filter", "widget": "hidden"},
      "semantic": {"reference": "recruitment/jobs/detail"},
      "pattern": "^$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
    }
  }, []),
  "returns": object("Loaded applications.", {
    "items": {"type": "array", "description": "Rows currently displayed in the applications table.", "items": applicationListRecord},
    "total": {"type": "integer", "description": "Matching rows."},
    "visibleCount": {"type": "integer", "description": "Displayed rows."}
  }, ["items", "total", "visibleCount"])
} satisfies PageView;
