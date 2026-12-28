import {activityCountsRecord} from "@/features/application/record.schema";
/** The live page/form contract; UI and Agent bindings consume this same declaration. */
import type {PageView} from "@/lib/pages/schema";
import {object} from "@/lib/pages/fields";
export const surface = {
  "screen": "talent-profile",
  "description": "Read actual resume evaluation records for the selected Application.",
  "route": "/recruitment/applications/:applicationId/talent/:id",
  "aliases": ["/recruitment/talent/:id", "/recruitment/talent/:id/applications/:applicationId"],
  "navigation": {"tab": "resume_evaluation"},
  "query": [],
  "params": object("Application location.", {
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
    }
  }, ["id", "applicationId"]),
  "returns": object("Loaded activity tab.", {
    activityCounts:{...activityCountsRecord,type:["object","null"]},activityCountError:{type:"string",description:"Visible activity-count API error; null counts are loading/unavailable, not zero."},
    "items": {
      "type": "array",
      "description": "Resume evaluation records displayed in this tab.",
      "items": object("Records displayed in this activity tab.", {
        "id": {"type": "string", "description": "Activity identifier."},
        "applicationId": {"type": "string", "description": "Application identifier."},
        "kind": {
          "type": "string",
          "description": "Activity kind.",
          "default": "",
          "maxLength": 180,
          "ui": {"label": "Activity kind", "widget": "text"},
          "enum": ["resume_evaluation"]
        },
        "title": {"type": "string", "description": "Activity title.", "default": "", "maxLength": 180, "ui": {"label": "Activity title", "widget": "text"}},
        "notes": {"type": "string", "description": "Notes.", "default": "", "maxLength": 12000, "ui": {"label": "Notes", "widget": "text"}},
        "createdAt": {"type": "integer", "description": "Creation time, as a Unix timestamp in milliseconds."},
        "outcome": {
          "type": "string",
          "description": "Decision.",
          "enum": ["", "yes", "no"],
          "default": "",
          "ui": {"label": "Decision", "widget": "pills", "labels": {"yes": "Yes", "no": "No"}}
        },
        "reviewer": {"type": "string", "description": "Reviewer.", "default": "", "maxLength": 180, "ui": {"label": "Reviewer", "widget": "text"}},
        "reviewerId": {"type": ["string", "null"], "description": "Reviewer account."},
        "reasons": {
          "type": "array",
          "description": "Evaluation reasons.",
          "items": {"type": "string", "description": "Reason.", "default": "", "maxLength": 120, "ui": {"label": "Reason", "widget": "text"}}
        }
      }, ["id", "applicationId", "kind", "title", "notes", "createdAt"])
    },
    "pending": {
      "type": "array",
      "description": "Awaiting evaluations displayed in this tab.",
      "items": object("Pending evaluation request.", {
        "id": {"type": "string", "description": "Request identifier."},
        "assigneeId": {
          "type": "string",
          "description": "Record identifier.",
          "default": "",
          "maxLength": 36,
          "ui": {"label": "Record identifier", "widget": "hidden"},
          "pattern": "^$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
        },
        "assignee": {"type": "string", "description": "Evaluator.", "default": "", "maxLength": 180, "ui": {"label": "Evaluator", "widget": "text"}},
        "assignedById": {
          "type": "string",
          "description": "Record identifier.",
          "default": "",
          "maxLength": 36,
          "ui": {"label": "Record identifier", "widget": "hidden"},
          "pattern": "^$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
        },
        "assignedBy": {"type": "string", "description": "Assigned by.", "default": "", "maxLength": 180, "ui": {"label": "Assigned by", "widget": "text"}},
        "createdAt": {"type": "integer", "description": "Assignment time, as a Unix timestamp in milliseconds."}
      }, ["id", "assigneeId", "assignee", "assignedById", "assignedBy", "createdAt"])
    }
  }, ["items", "pending"])
} satisfies PageView;
