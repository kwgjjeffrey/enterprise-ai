/** The live page/form contract; UI and Agent bindings consume this same declaration. */
import type {PageView} from "@/lib/pages/schema";
import {object} from "@/lib/pages/fields";
export const surface = {
  "description": "Read the current user's resume evaluation and interview tasks. Scheduled interviews are pending until feedback is recorded; cancelled interviews are excluded.",
  "query": ["status", "type"],
  "params": object("Task filters.", {
    "status": {
      "type": "string",
      "description": "Task status.",
      "enum": ["pending", "completed"],
      "default": "pending",
      "ui": {"label": "Task status", "widget": "pills", "labels": {"pending": "Pending", "completed": "Completed"}}
    },
    "type": {
      "type": "string",
      "description": "Task type.",
      "enum": ["all", "resume_evaluation", "interview"],
      "default": "all",
      "ui": {"label": "Task type", "widget": "select", "labels": {"all": "All tasks", "resume_evaluation": "Resume evaluation", "interview": "Interview"}}
    }
  }, []),
  "returns": object("Actual visible tasks.", {
    "items": {
      "type": "array",
      "description": "Assigned resume evaluation or interview tasks.",
      "items": object("Assigned resume evaluation or interview task.", {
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
      }, ["id", "applicationId", "talentId", "candidate", "job", "assignee", "kind", "scheduledAt", "activityId"])
    },
    "total": {"type": "integer", "description": "Visible tasks."}
  }, ["items", "total"])
} satisfies PageView;
