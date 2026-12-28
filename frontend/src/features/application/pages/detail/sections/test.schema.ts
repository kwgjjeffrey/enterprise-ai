import {activityCountsRecord} from "@/features/application/record.schema";
/** The live page/form contract; UI and Agent bindings consume this same declaration. */
import type {PageView} from "@/lib/pages/schema";
import {object} from "@/lib/pages/fields";
export const surface = {
  "screen": "talent-profile",
  "description": "Read actual test records for the selected Application.",
  "route": "/recruitment/applications/:applicationId/talent/:id",
  "aliases": ["/recruitment/talent/:id", "/recruitment/talent/:id/applications/:applicationId"],
  "navigation": {"tab": "test"},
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
      "description": "Test records displayed in this tab.",
      "items": object("Records displayed in this activity tab.", {
        "id": {"type": "string", "description": "Test record identifier; use it to reopen this record for editing."},
        "applicationId": {"type": "string", "description": "Application identifier."},
        "kind": {
          "type": "string",
          "description": "Activity kind.",
          "default": "",
          "maxLength": 180,
          "ui": {"label": "Activity kind", "widget": "text"},
          "enum": ["test"]
        },
        "title": {"type": "string", "description": "Activity title.", "default": "", "maxLength": 180, "ui": {"label": "Activity title", "widget": "text"}},
        "notes": {"type": "string", "description": "Notes.", "default": "", "maxLength": 12000, "ui": {"label": "Notes", "widget": "text"}},
        "createdAt": {"type": "integer", "description": "Creation time, as a Unix timestamp in milliseconds."},
        "status": {
          "type": "string",
          "description": "Result.",
          "enum": ["pending", "passed", "failed"],
          "default": "pending",
          "ui": {"label": "Result", "widget": "pills", "labels": {"pending": "Pending", "passed": "Passed", "failed": "Failed"}}
        },
        "score": {"type": ["integer", "null"], "description": "Score out of 100."}
      }, ["id", "applicationId", "kind", "title", "notes", "createdAt"])
    }
  }, ["items"])
} satisfies PageView;
