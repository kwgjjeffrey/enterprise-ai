/** The live page/form contract; UI and Agent bindings consume this same declaration. */
import type {PageView} from "@/lib/pages/schema";
import {object} from "@/lib/pages/fields";
export const surface = {
  "description": "Create or edit Interview feedback. Reference a scheduled arrangement to evaluate it, or omit arrangementId to record feedback directly and create its arrangement automatically.",
  "route": "/recruitment/applications/:applicationId/talent/:id",
  "mode": "form",
  "query": ["activityId", "arrangementId"],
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
    "arrangementId": {
      "type": "string",
      "description": "Scheduled interview to evaluate; optional.",
      "default": "",
      "maxLength": 36,
      "ui": {"label": "Scheduled interview to evaluate; optional", "widget": "hidden"},
      "pattern": "^$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
    },
    "outcome": {
      "type": "string",
      "description": "Result.",
      "enum": ["", "strong_yes", "yes", "mixed", "no"],
      "default": "",
      "ui": {"label": "Result", "widget": "radio", "labels": {"strong_yes": "Strong yes", "yes": "Yes", "mixed": "Mixed", "no": "No"}}
    },
    "notes": {"type": "string", "description": "Feedback.", "default": "", "maxLength": 12000, "ui": {"label": "Feedback", "widget": "textarea"}},
    "interviewer": {
      "type": "string",
      "description": "Interviewer.",
      "default": "",
      "maxLength": 120,
      "ui": {"label": "Interviewer", "widget": "select", "optionsFrom": "interviewers"}
    }
  }, ["id", "applicationId", "interviewer", "outcome"]),
  "actions": {
    "save": {
      "label": "Save",
      "description": "Validate the current draft and persist it using the normal page submission. Returns the saved record identifier.",
      "returns": object("Persisted record returned by the same action used by the page button.", {"id": {"type": "string", "description": "Persisted record identifier."}}, ["id"])
    }
  },
  "screen": "talent-profile",
  "aliases": ["/recruitment/talent/:id", "/recruitment/talent/:id/applications/:applicationId"],
  "navigation": {"tab": "interview", "editor": "interview"},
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
      "arrangementId": {
        "type": "string",
        "description": "Scheduled interview to evaluate; optional.",
        "default": "",
        "maxLength": 36,
        "ui": {"label": "Scheduled interview to evaluate; optional", "widget": "hidden"},
        "pattern": "^$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
      },
      "outcome": {
        "type": "string",
        "description": "Result.",
        "enum": ["", "strong_yes", "yes", "mixed", "no"],
        "default": "",
        "ui": {"label": "Result", "widget": "radio", "labels": {"strong_yes": "Strong yes", "yes": "Yes", "mixed": "Mixed", "no": "No"}}
      },
      "notes": {"type": "string", "description": "Feedback.", "default": "", "maxLength": 12000, "ui": {"label": "Feedback", "widget": "textarea"}},
      "interviewer": {
        "type": "string",
        "description": "Interviewer.",
        "default": "",
        "maxLength": 120,
        "ui": {"label": "Interviewer", "widget": "select", "optionsFrom": "interviewers"}
      }
    }, ["id", "applicationId", "activityId", "arrangementId", "outcome", "notes", "interviewer"]),
    "pending": {"type": "boolean", "description": "Whether a submission is running."},
    "error": {"type": "string", "description": "Visible form error."},
    "options": {"type": "object", "description": "Choices currently loaded by the controls.", "additionalProperties": true}
  }, ["values", "pending", "error", "options"]),
  "rules": ["Use arrangementId to attach feedback to a scheduled interview. Without it, saving feedback automatically creates the associated arrangement."]
} satisfies PageView;
