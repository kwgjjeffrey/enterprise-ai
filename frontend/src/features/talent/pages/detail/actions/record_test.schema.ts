/** The live page/form contract; UI and Agent bindings consume this same declaration. */
import type {PageView} from "@/lib/pages/schema";
import {object} from "@/lib/pages/fields";
export const surface = {
  "description": "Create or edit a Test for this Application. Set activityId to an empty string to append a new Test without replacing existing records; use a persisted activityId only to edit that record.",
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
    "status": {
      "type": "string",
      "description": "Result.",
      "enum": ["pending", "passed", "failed"],
      "default": "pending",
      "ui": {"label": "Result", "widget": "pills", "labels": {"pending": "Pending", "passed": "Passed", "failed": "Failed"}}
    },
    "score": {
      "type": ["integer", "null"],
      "description": "Optional score, out of 100.",
      "default": null,
      "minimum": 0,
      "maximum": 100,
      "semantic": {"range": {"min": 0, "max": 100}, "unit": "points out of 100"},
      "ui": {"label": "Score (optional)"}
    }
  }, ["id", "applicationId"]),
  "actions": {
    "save": {
      "label": "Save",
      "description": "Validate the current draft and persist it using the normal page submission. Returns the saved record identifier.",
      "returns": object("Persisted record returned by the same action used by the page button.", {"id": {"type": "string", "description": "Persisted record identifier."}}, ["id"])
    }
  },
  "screen": "talent-profile",
  "aliases": ["/recruitment/talent/:id", "/recruitment/talent/:id/applications/:applicationId"],
  "navigation": {"tab": "test", "editor": "test"},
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
      "status": {
        "type": "string",
        "description": "Result.",
        "enum": ["pending", "passed", "failed"],
        "default": "pending",
        "ui": {"label": "Result", "widget": "pills", "labels": {"pending": "Pending", "passed": "Passed", "failed": "Failed"}}
      },
      "score": {
        "type": ["integer", "null"],
        "description": "Optional score, out of 100.",
        "default": null,
        "minimum": 0,
        "maximum": 100,
        "semantic": {"range": {"min": 0, "max": 100}, "unit": "points out of 100"},
        "ui": {"label": "Score (optional)"}
      }
    }, ["id", "applicationId", "activityId", "status", "score"]),
    "pending": {"type": "boolean", "description": "Whether a submission is running."},
    "error": {"type": "string", "description": "Visible form error."},
    "options": {"type": "object", "description": "Choices currently loaded by the controls.", "additionalProperties": true}
  }, ["values", "pending", "error", "options"])
} satisfies PageView;
