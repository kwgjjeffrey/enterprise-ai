/** The live page/form contract; UI and Agent bindings consume this same declaration. */
import type {PageView} from "@/lib/pages/schema";
import {object} from "@/lib/pages/fields";
export const surface = {
  "description": "Create or edit Resume evaluation.",
  "route": "/recruitment/applications/:applicationId/talent/:id",
  "mode": "form",
  "query": ["activityId"],
  "params": object("Editable draft and record location.", {
    "id": {
      "type": "string",
      "description": "Talent identifier.",
      "default": "",
      "maxLength": 36,
      "ui": {"label": "Talent identifier", "widget": "hidden"},
      "pattern": "^$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
    },
    "applicationId": {
      "type": "string",
      "description": "Application identifier.",
      "default": "",
      "maxLength": 36,
      "ui": {"label": "Application identifier", "widget": "hidden"},
      "pattern": "^$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
    },
    "activityId": {
      "type": "string",
      "description": "Existing activity to edit; empty creates a new record.",
      "default": "",
      "maxLength": 36,
      "ui": {"label": "Existing activity to edit; empty creates a new record", "widget": "hidden"},
      "pattern": "^$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
    },
    "outcome": {
      "type": "string",
      "description": "Decision.",
      "enum": ["", "yes", "no"],
      "default": "",
      "ui": {"label": "Decision", "widget": "pills", "labels": {"yes": "Yes", "no": "No"}}
    },
    "reasons": {
      "type": "array",
      "description": "Evaluation reasons; choose presets or add custom reasons.",
      "default": [],
      "items": {"type": "string", "description": "Reason.", "default": "", "maxLength": 120, "ui": {"label": "Reason", "widget": "text"}},
      "ui": {"label": "Reasons", "widget": "multi-choice", "optionsFrom": "reasons"}
    },
    "notes": {"type": "string", "description": "Notes.", "default": "", "maxLength": 12000, "ui": {"label": "Notes", "widget": "textarea"}}
  }, ["id", "applicationId", "outcome"]),
  "actions": {
    "save": {
      "label": "Save",
      "description": "Validate the current draft and persist it using the normal page submission. Returns the saved record identifier.",
      "returns": object("Persisted record returned by the same action used by the page button.", {"id": {"type": "string", "description": "Persisted record identifier."}}, ["id"])
    }
  },
  "screen": "talent-profile",
  "aliases": ["/recruitment/talent/:id", "/recruitment/talent/:id/applications/:applicationId"],
  "navigation": {"tab": "resume_evaluation", "editor": "resume_evaluation"},
  "returns": object("Current form values.", {
    "values": object("Current visible draft, not yet saved.", {
      "id": {
        "type": "string",
        "description": "Talent identifier.",
        "default": "",
        "maxLength": 36,
        "ui": {"label": "Talent identifier", "widget": "hidden"},
        "pattern": "^$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
      },
      "applicationId": {
        "type": "string",
        "description": "Application identifier.",
        "default": "",
        "maxLength": 36,
        "ui": {"label": "Application identifier", "widget": "hidden"},
        "pattern": "^$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
      },
      "activityId": {
        "type": "string",
        "description": "Existing activity to edit; empty creates a new record.",
        "default": "",
        "maxLength": 36,
        "ui": {"label": "Existing activity to edit; empty creates a new record", "widget": "hidden"},
        "pattern": "^$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
      },
      "outcome": {
        "type": "string",
        "description": "Decision.",
        "enum": ["", "yes", "no"],
        "default": "",
        "ui": {"label": "Decision", "widget": "pills", "labels": {"yes": "Yes", "no": "No"}}
      },
      "reasons": {
        "type": "array",
        "description": "Evaluation reasons; choose presets or add custom reasons.",
        "default": [],
        "items": {"type": "string", "description": "Reason.", "default": "", "maxLength": 120, "ui": {"label": "Reason", "widget": "text"}},
        "ui": {"label": "Reasons", "widget": "multi-choice", "optionsFrom": "reasons"}
      },
      "notes": {"type": "string", "description": "Notes.", "default": "", "maxLength": 12000, "ui": {"label": "Notes", "widget": "textarea"}}
    }, ["id", "applicationId", "activityId", "outcome", "reasons", "notes"]),
    "pending": {"type": "boolean", "description": "Whether a submission is running."},
    "error": {"type": "string", "description": "Visible form error."},
    "options": {"type": "object", "description": "Choices currently loaded by the controls.", "additionalProperties": true}
  }, ["values", "pending", "error", "options"])
} satisfies PageView;
