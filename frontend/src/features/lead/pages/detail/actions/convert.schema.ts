/** The live page/form contract; UI and Agent bindings consume this same declaration. */
import type {PageView} from "@/lib/pages/schema";
import {object} from "@/lib/pages/fields";
export const surface = {
  "description": "Convert the Lead to Talent using a phone value. Existing Talent is reused by phone; Lead notes are snapshotted and locked.",
  "route": "/recruitment/leads/:id",
  "mode": "form",
  "query": [],
  "params": object("Editable draft and record location.", {
    "id": {
      "type": "string",
      "description": "Lead identifier.",
      "default": "",
      "maxLength": 36,
      "ui": {"label": "Lead identifier", "widget": "hidden"},
      "pattern": "^$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
    },
    "phoneE164": {"type": "string", "description": "Phone for Talent.", "default": "", "maxLength": 50, "ui": {"label": "Phone for Talent", "inputType": "tel"}},
    "availability": {
      "type": "string",
      "description": "Availability.",
      "enum": ["open", "in_conversation", "unavailable"],
      "default": "in_conversation",
      "ui": {"label": "Availability", "widget": "select", "labels": {"open": "Open to work", "in_conversation": "In conversation", "unavailable": "Unavailable"}}
    }
  }, ["id", "phoneE164"]),
  "actions": {
    "save": {
      "label": "Save",
      "description": "Validate the current draft and persist it using the normal page submission. Returns the saved record identifier.",
      "returns": object("Persisted record returned by the same action used by the page button.", {"id": {"type": "string", "description": "Persisted record identifier."}}, ["id"])
    }
  },
  "screen": "lead-profile",
  "navigation": {"panel": "convert"},
  "returns": object("Current form values.", {
    "values": object("Current visible draft, not yet saved.", {
      "id": {
        "type": "string",
        "description": "Lead identifier.",
        "default": "",
        "maxLength": 36,
        "ui": {"label": "Lead identifier", "widget": "hidden"},
        "pattern": "^$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
      },
      "phoneE164": {"type": "string", "description": "Phone for Talent.", "default": "", "maxLength": 50, "ui": {"label": "Phone for Talent", "inputType": "tel"}},
      "availability": {
        "type": "string",
        "description": "Availability.",
        "enum": ["open", "in_conversation", "unavailable"],
        "default": "in_conversation",
        "ui": {"label": "Availability", "widget": "select", "labels": {"open": "Open to work", "in_conversation": "In conversation", "unavailable": "Unavailable"}}
      }
    }, ["id", "phoneE164", "availability"]),
    "pending": {"type": "boolean", "description": "Whether a submission is running."},
    "error": {"type": "string", "description": "Visible form error."},
    "options": {"type": "object", "description": "Choices currently loaded by the controls.", "additionalProperties": true}
  }, ["values", "pending", "error", "options"])
} satisfies PageView;
