/** The live page/form contract; UI and Agent bindings consume this same declaration. */
import type {PageView} from "@/lib/pages/schema";
import {object} from "@/lib/pages/fields";
import {resumeSchema} from "@/features/talent/resume.schema";
export const surface = {
  "description": "Read the task candidate's resume and complete the assigned evaluation. The server verifies task ownership.",
  "route": "/recruitment/tasks",
  "mode": "form",
  "query": ["task", "status"],
  "params": object("Editable draft and record location.", {
    "task": {
      "type": "string",
      "description": "Pending evaluation task identifier.",
      "default": "",
      "maxLength": 36,
      "ui": {"label": "Pending evaluation task identifier", "widget": "hidden"},
      "pattern": "^$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
    },
    "status": {
      "type": "string",
      "description": "Task status.",
      "enum": ["pending", "completed"],
      "default": "pending",
      "ui": {"label": "Task status", "widget": "pills", "labels": {"pending": "Pending", "completed": "Completed"}}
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
  }, ["task", "outcome"]),
  "actions": {
    "save": {
      "label": "Save",
      "description": "Validate the current draft and persist it using the normal page submission. Returns the saved record identifier.",
      "returns": object("Persisted record returned by the same action used by the page button.", {"id": {"type": "string", "description": "Persisted record identifier."}}, ["id"])
    }
  },
  "navigation": {"mode": "review"},
  "returns": object("Task resume and evaluation draft.", {
    "values": object("Current draft.", {
      "task": {
        "type": "string",
        "description": "Record identifier.",
        "default": "",
        "maxLength": 36,
        "ui": {"label": "Record identifier", "widget": "hidden"},
        "pattern": "^$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
      },
      "status": {
        "type": "string",
        "description": "Task status.",
        "enum": ["pending", "completed"],
        "default": "pending",
        "ui": {"label": "Task status", "widget": "pills", "labels": {"pending": "Pending", "completed": "Completed"}}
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
    }, ["task", "status", "outcome", "reasons", "notes"]),
    "pending": {"type": "boolean", "description": "Submission in progress."},
    "error": {"type": "string", "description": "Visible error.", "default": "", "maxLength": 180, "ui": {"label": "Visible error", "widget": "text"}},
    "options": {"type": "object", "description": "Choices currently loaded by the controls.", "additionalProperties": true},
    "task": object("Assigned resume evaluation or interview task.", {
      "id": {"type": "string", "description": "Task identifier."},
      "applicationId": {
        "type": "string",
        "description": "Application identifier.",
        "default": "",
        "maxLength": 36,
        "ui": {"label": "Application identifier", "widget": "hidden"},
        "pattern": "^$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
      },
      "talentId": {
        "type": "string",
        "description": "Talent identifier.",
        "default": "",
        "maxLength": 36,
        "ui": {"label": "Talent identifier", "widget": "hidden"},
        "pattern": "^$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
      },
      "candidate": {"type": "string", "description": "Candidate.", "default": "", "maxLength": 180, "ui": {"label": "Candidate", "widget": "text"}},
      "job": {"type": "string", "description": "Job.", "default": "", "maxLength": 180, "ui": {"label": "Job", "widget": "text"}},
      "assignee": {"type": "string", "description": "Assignee.", "default": "", "maxLength": 180, "ui": {"label": "Assignee", "widget": "text"}},
      "kind": {"type": "string", "description": "Task kind.", "default": "", "maxLength": 180, "ui": {"label": "Task kind", "widget": "text"}},
      "scheduledAt": {"type": ["integer", "null"], "description": "Interview start as a Unix timestamp in milliseconds, or null for resume evaluations."},
      "activityId": {"type": ["string", "null"], "description": "Saved evaluation, or null while pending."}
    }, ["id", "applicationId", "talentId", "candidate", "job", "assignee", "kind", "scheduledAt", "activityId"]),
    "record": object("Resume currently displayed for this task.", {"resume": resumeSchema}, ["resume"])
  }, ["values", "pending", "error", "options", "task", "record"])
} satisfies PageView;
