import {activityCountsRecord} from "@/features/application/record.schema";
/** The live page/form contract; UI and Agent bindings consume this same declaration. */
import type {PageView} from "@/lib/pages/schema";
import {object} from "@/lib/pages/fields";
export const surface = {
  "screen": "talent-profile",
  "description": "Read actual interview records for the selected Application.",
  "route": "/recruitment/applications/:applicationId/talent/:id",
  "aliases": ["/recruitment/talent/:id", "/recruitment/talent/:id/applications/:applicationId"],
  "navigation": {"tab": "interview"},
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
    },
    "activityId": {
      "type": "string",
      "description": "Scheduled interview to cancel.",
      "default": "",
      "maxLength": 36,
      "ui": {"label": "Scheduled interview to cancel", "widget": "hidden"},
      "pattern": "^$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
    }
  }, ["id", "applicationId"]),
  "returns": object("Loaded activity tab.", {
    activityCounts:{...activityCountsRecord,type:["object","null"]},activityCountError:{type:"string",description:"Visible activity-count API error; null counts are loading/unavailable, not zero."},
    "items": {
      "type": "array",
      "description": "Visible activity records and linked interview feedback.",
      "items": object("Records displayed in this activity tab.", {
        "id": {"type": "string", "description": "Activity identifier."},
        "applicationId": {"type": "string", "description": "Application identifier."},
        "kind": {
          "type": "string",
          "description": "Activity kind.",
          "default": "",
          "maxLength": 180,
          "ui": {"label": "Activity kind", "widget": "text"},
          "enum": ["interview_arrangement", "interview"]
        },
        "title": {"type": "string", "description": "Activity title.", "default": "", "maxLength": 180, "ui": {"label": "Activity title", "widget": "text"}},
        "notes": {"type": "string", "description": "Notes.", "default": "", "maxLength": 12000, "ui": {"label": "Notes", "widget": "text"}},
        "arrangementId": {"type": ["string", "null"], "description": "Related interview arrangement."},
        "createdAt": {"type": "integer", "description": "Creation time, as a Unix timestamp in milliseconds."},
        "status": {"type": "string", "description": "Status.", "default": "", "maxLength": 180, "ui": {"label": "Status", "widget": "text"}},
        "outcome": {
          "type": "string",
          "description": "Result.",
          "enum": ["", "strong_yes", "yes", "mixed", "no"],
          "default": "",
          "ui": {"label": "Result", "widget": "radio", "labels": {"strong_yes": "Strong yes", "yes": "Yes", "mixed": "Mixed", "no": "No"}}
        },
        "interviewer": {"type": "string", "description": "Interviewer.", "default": "", "maxLength": 120, "ui": {"label": "Interviewer", "widget": "text"}},
        "interviewerId": {"type": ["string", "null"], "description": "Registered interviewer account, if linked."},
        "scheduledAt": {"type": "integer", "description": "Scheduled start, as a Unix timestamp in milliseconds."},
        "endsAt": {"type": ["integer", "null"], "description": "Scheduled end, as a Unix timestamp in milliseconds."},
        "occurredAt": {"type": "integer", "description": "Interview occurrence, as a Unix timestamp in milliseconds."},
        "timeZone": {"type": "string", "description": "Time zone.", "default": "", "maxLength": 180, "ui": {"label": "Time zone", "widget": "text"}},
        "mode": {"type": "string", "description": "Interview format.", "default": "", "maxLength": 180, "ui": {"label": "Interview format", "widget": "text"}},
        "building": {"type": "string", "description": "Building.", "default": "", "maxLength": 180, "ui": {"label": "Building", "widget": "text"}},
        "floor": {"type": "string", "description": "Floor.", "default": "", "maxLength": 180, "ui": {"label": "Floor", "widget": "text"}},
        "meetingRoom": {"type": "string", "description": "Meeting room.", "default": "", "maxLength": 180, "ui": {"label": "Meeting room", "widget": "text"}},
        "location": {"type": "string", "description": "Meeting location.", "default": "", "maxLength": 500, "ui": {"label": "Meeting location", "widget": "text"}}
      }, ["id", "applicationId", "kind", "title", "notes", "arrangementId", "createdAt"])
    }
  }, ["items"]),
  "actions": {
    "cancel_interview": {
      "label": "Cancel interview",
      "requires": ["activityId"],
      "description": "Cancel the selected scheduled interview using the same handler as its card button.",
      "returns": object("Cancelled arrangement.", {"id": {"type": "string", "description": "Arrangement identifier."}}, ["id"])
    },
    "join_video": {
      "label": "Join video interview",
      "requires": ["activityId"],
      "description": "Open the browser video room for the selected scheduled remote interview, using the same action as its card button.",
      "returns": object("Interview room location.", {"id": {"type": "string", "description": "Room identifier."}, "url": {"type": "string", "description": "Authenticated interviewer page path."}}, ["id", "url"])
    }
  }
} satisfies PageView;
