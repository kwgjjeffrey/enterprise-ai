/** The live page/form contract; UI and Agent bindings consume this same declaration. */
import type {PageView} from "@/lib/pages/schema";
import {object} from "@/lib/pages/fields";
import {noteRecord, relatedLeadRecord} from "@/features/lead/record.schema";
export const surface = {
  "description": "Read communication history and related Leads; add a new Talent note.",
  "route": "/recruitment/talent/:id",
  "mode": "form",
  "query": ["applicationId"],
  "params": object("Editable draft and record location.", {
    "id": {
      "type": "string",
      "description": "Talent identifier.",
      "default": "",
      "maxLength": 36,
      "ui": {"label": "Talent identifier", "widget": "hidden"},
      "pattern": "^$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
    },
    "body": {
      "type": "string",
      "description": "Note.",
      "default": "",
      "maxLength": 12000,
      "ui": {"label": "Note", "widget": "textarea", "placeholder": "Record a conversation or follow-up…"}
    },
    "applicationId": {
      "type": "string",
      "description": "Application identifier.",
      "default": "",
      "maxLength": 36,
      "ui": {"label": "Application identifier", "widget": "hidden"},
      "semantic": {"reference": "recruitment/applications/detail"},
      "pattern": "^$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
    }
  }, ["id", "body"]),
  "actions": {
    "save": {
      "label": "Save",
      "description": "Validate the current draft and persist it using the normal page submission. Returns the saved record identifier.",
      "returns": object("Persisted record returned by the same action used by the page button.", {"id": {"type": "string", "description": "Persisted record identifier."}}, ["id"])
    }
  },
  "screen": "talent-profile",
  "navigation": {"tab": "notes"},
  "returns": object("Actual Talent notes and draft.", {
    "values": object("Current note draft.", {
      "id": {
        "type": "string",
        "description": "Record identifier.",
        "default": "",
        "maxLength": 36,
        "ui": {"label": "Record identifier", "widget": "hidden"},
        "pattern": "^$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
      },
      "body": {"type": "string", "description": "Note.", "default": "", "maxLength": 12000, "ui": {"label": "Note", "widget": "text"}}
    }, ["id", "body"]),
    "pending": {"type": "boolean", "description": "Submission in progress."},
    "error": {"type": "string", "description": "Visible error.", "default": "", "maxLength": 180, "ui": {"label": "Visible error", "widget": "text"}},
    "options": {"type": "object", "description": "Choices currently loaded by the controls.", "additionalProperties": true},
    "notes": {"type": "array", "description": "Loaded communication history including Lead snapshots.", "items": noteRecord},
    "leads": {"type": "array", "description": "Related Lead sources.", "items": relatedLeadRecord}
  }, ["values", "pending", "error", "options", "notes", "leads"]),
  "aliases": ["/recruitment/applications/:applicationId/talent/:id", "/recruitment/talent/:id/applications/:applicationId"]
} satisfies PageView;
