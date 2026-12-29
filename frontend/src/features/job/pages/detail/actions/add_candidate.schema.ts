/** The live page/form contract; UI and Agent bindings consume this same declaration. */
import type {PageView} from "@/lib/pages/schema";
import {object} from "@/lib/pages/fields";
import {channelSourceField} from "@/features/settings/channel-source.schema";
export const surface = {
  "description": "Add an existing Talent to this open Job. Search to select the same candidate offered by the page.",
  "route": "/recruitment/jobs/:id",
  "mode": "form",
  "query": [],
  "params": object("Editable draft and record location.", {
    channelSourceId:channelSourceField(),
    "id": {
      "type": "string",
      "description": "Job identifier.",
      "default": "",
      "maxLength": 36,
      "ui": {"label": "Job identifier", "widget": "hidden"},
      "semantic": {"reference": "recruitment/jobs/detail"},
      "pattern": "^$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
    },
    "q": {"type": "string", "description": "Find a candidate.", "default": "", "maxLength": 120, "ui": {"label": "Find a candidate", "widget": "text"}},
    "talentId": {
      "type": "string",
      "description": "Talent identifier.",
      "default": "",
      "maxLength": 36,
      "ui": {"label": "Candidate", "widget": "select", "optionsFrom": "candidates"},
      "semantic": {"reference": "recruitment/talent/detail"},
      "pattern": "^$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
    }
  }, ["id", "talentId"]),
  "actions": {
    "save": {
      "label": "Save",
      "description": "Validate the current draft and persist it using the normal page submission. Returns the saved record identifier.",
      "returns": object("Persisted record returned by the same action used by the page button.", {"id": {"type": "string", "description": "Persisted record identifier."}}, ["id"])
    }
  },
  "screen": "job-detail",
  "navigation": {"panel": "add_candidate"},
  "returns": object("Current form values.", {
    "values": object("Current visible draft, not yet saved.", {
      channelSourceId:channelSourceField(),
      "id": {
        "type": "string",
        "description": "Job identifier.",
        "default": "",
        "maxLength": 36,
        "ui": {"label": "Job identifier", "widget": "hidden"},
        "semantic": {"reference": "recruitment/jobs/detail"},
        "pattern": "^$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
      },
      "q": {"type": "string", "description": "Find a candidate.", "default": "", "maxLength": 120, "ui": {"label": "Find a candidate", "widget": "text"}},
      "talentId": {
        "type": "string",
        "description": "Talent identifier.",
        "default": "",
        "maxLength": 36,
        "ui": {"label": "Candidate", "widget": "select", "optionsFrom": "candidates"},
        "semantic": {"reference": "recruitment/talent/detail"},
        "pattern": "^$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
      }
    }, ["id", "q", "talentId"]),
    "pending": {"type": "boolean", "description": "Whether a submission is running."},
    "error": {"type": "string", "description": "Visible form error."},
    "options": {"type": "object", "description": "Choices currently loaded by the controls.", "additionalProperties": true}
  }, ["values", "pending", "error", "options"])
} satisfies PageView;
