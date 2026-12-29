import {activityCountsRecord} from "@/features/application/record.schema";
/** The live page/form contract; UI and Agent bindings consume this same declaration. */
import type {PageView} from "@/lib/pages/schema";
import {object} from "@/lib/pages/fields";
export const surface = {
  "screen": "talent-profile",
  "description": "Read actual offer records for the selected Application.",
  "route": "/recruitment/applications/:applicationId/talent/:id",
  "aliases": ["/recruitment/talent/:id", "/recruitment/talent/:id/applications/:applicationId"],
  "navigation": {"tab": "offer"},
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
      "description": "Offer records displayed in this tab.",
      "items": object("Records displayed in this activity tab.", {
        "id": {"type": "string", "description": "Activity identifier."},
        "applicationId": {"type": "string", "description": "Application identifier."},
        "kind": {
          "type": "string",
          "description": "Activity kind.",
          "default": "",
          "maxLength": 180,
          "ui": {"label": "Activity kind", "widget": "text"},
          "enum": ["offer"]
        },
        "title": {"type": "string", "description": "Activity title.", "default": "", "maxLength": 180, "ui": {"label": "Activity title", "widget": "text"}},
        "notes": {"type": "string", "description": "Notes.", "default": "", "maxLength": 12000, "ui": {"label": "Notes", "widget": "text"}},
        "createdAt": {"type": "integer", "description": "Creation time, as a Unix timestamp in milliseconds."},
        "status": {
          "type": "string",
          "description": "Status.",
          "enum": ["draft", "extended", "accepted", "declined", "withdrawn"],
          "default": "draft",
          "ui": {
            "label": "Status",
            "widget": "pills",
            "labels": {"draft": "Draft", "extended": "Extended", "accepted": "Accepted", "declined": "Declined", "withdrawn": "Withdrawn"}
          }
        },
        "terms": {"type": "string", "description": "Offer terms.", "default": "", "maxLength": 12000, "ui": {"label": "Offer terms", "widget": "text"}}
      }, ["id", "applicationId", "kind", "title", "notes", "createdAt"])
    }
  }, ["items"])
} satisfies PageView;
