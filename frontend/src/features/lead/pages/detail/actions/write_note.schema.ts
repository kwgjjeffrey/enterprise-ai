/** The live page/form contract; UI and Agent bindings consume this same declaration. */
import type {PageView} from "@/lib/pages/schema";
import {object} from "@/lib/pages/fields";
import {noteRecord} from "@/features/lead/record.schema";
export const surface = {
  "description": "Create or edit a communication note on an unconverted Lead. Converted notes are immutable.",
  "route": "/leads/:id",
  "mode": "form",
  "query": ["noteId"],
  "params": object("Editable draft and record location.", {
    "id": {
      "type": "string",
      "description": "Lead identifier.",
      "default": "",
      "maxLength": 36,
      "ui": {"label": "Lead identifier", "widget": "hidden"},
      "pattern": "^$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
    },
    "noteId": {
      "type": "string",
      "description": "Existing note identifier; empty creates a new note.",
      "default": "",
      "maxLength": 36,
      "ui": {"label": "Existing note identifier; empty creates a new note", "widget": "hidden"},
      "pattern": "^$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
    },
    "body": {"type": "string", "description": "Note.", "default": "", "maxLength": 12000, "ui": {"label": "Note", "widget": "textarea"}},
    "author": {"type": "string", "description": "Author (optional).", "default": "", "maxLength": 120, "ui": {"label": "Author (optional)", "widget": "text"}}
  }, ["id", "body"]),
  "actions": {
    "save": {
      "label": "Save",
      "description": "Validate the current draft and persist it using the normal page submission. Returns the saved record identifier.",
      "returns": object("Persisted record returned by the same action used by the page button.", {"id": {"type": "string", "description": "Persisted record identifier."}}, ["id"])
    }
  },
  "screen": "lead-profile",
  "navigation": {"panel": "notes"},
  "returns": object("Actual notes and the visible note editor.", {
    "values": object("Current note draft.", {
      "id": {
        "type": "string",
        "description": "Lead identifier.",
        "default": "",
        "maxLength": 36,
        "ui": {"label": "Lead identifier", "widget": "hidden"},
        "pattern": "^$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
      },
      "noteId": {
        "type": "string",
        "description": "Existing note identifier; empty creates a new note.",
        "default": "",
        "maxLength": 36,
        "ui": {"label": "Existing note identifier; empty creates a new note", "widget": "hidden"},
        "pattern": "^$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
      },
      "body": {"type": "string", "description": "Note.", "default": "", "maxLength": 12000, "ui": {"label": "Note", "widget": "textarea"}},
      "author": {"type": "string", "description": "Author (optional).", "default": "", "maxLength": 120, "ui": {"label": "Author (optional)", "widget": "text"}}
    }, ["id", "noteId", "body", "author"]),
    "pending": {"type": "boolean", "description": "Submission in progress."},
    "error": {"type": "string", "description": "Visible error.", "default": "", "maxLength": 180, "ui": {"label": "Visible error", "widget": "text"}},
    "options": {"type": "object", "description": "Choices currently loaded by the controls.", "additionalProperties": true},
    "notes": {"type": "array", "description": "Actual Lead notes.", "items": noteRecord},
    "writable": {"type": "boolean", "description": "Whether notes remain editable."}
  }, ["values", "pending", "error", "options", "notes", "writable"])
} satisfies PageView;
