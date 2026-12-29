/** The live page/form contract; UI and Agent bindings consume this same declaration. */
import type {PageView} from "@/lib/pages/schema";
import {object} from "@/lib/pages/fields";
import {resumeSchema} from "@/features/talent/resume.schema";
export const surface = {
  "description": "Create a canonical Talent profile. A phone value is required; no international phone format is imposed. Role, company and years of experience are derived from resume.experience on save, never filled separately. Filling is a draft until action save.",
  "route": "/recruitment/talent/new",
  "mode": "form",
  "query": [],
  "params": object("Editable draft and record location.", {
    "name": {"type": "string", "description": "Name.", "default": "", "maxLength": 180, "ui": {"label": "Name", "widget": "text"}},
    "phoneE164": {"type": "string", "description": "Phone.", "default": "", "maxLength": 50, "ui": {"label": "Phone", "inputType": "tel"}},
    "email": {"type": "string", "description": "Email.", "default": "", "maxLength": 320, "ui": {"label": "Email", "inputType": "email"}},
    "location": {"type": "string", "description": "Location.", "default": "", "maxLength": 120, "ui": {"label": "Location", "widget": "text"}},
    "availability": {
      "type": "string",
      "description": "Availability.",
      "default": "open",
      "enum": ["open", "in_conversation", "unavailable"],
      "ui": {"label": "Availability", "widget": "select", "labels": {"open": "Open to work", "in_conversation": "In conversation", "unavailable": "Unavailable"}}
    },
    "tags": {
      "type": "array",
      "description": "General candidate tags, not limited to skills.",
      "default": [],
      "items": {"type": "string", "description": "Tag.", "default": "", "maxLength": 120, "ui": {"label": "Tag", "widget": "text"}},
      "ui": {"label": "Tags", "widget": "tags", "separator": ","}
    },
    "resume": resumeSchema
  }, ["name", "phoneE164"]),
  "actions": {
    "save": {
      "label": "Save",
      "description": "Create one Talent using the current draft. A phone already used by another Talent is rejected without changing that profile.",
      "returns": object("Created Talent.", {"id": {"type": "string", "description": "Created Talent identifier. Use it as id to open the candidate profile.", "semantic": {"reference": "recruitment/talent/detail"}}}, ["id"])
    }
  },
  "screen": "talent-editor",
  "returns": object("Current form values.", {
    "values": object("Current visible draft, not yet saved.", {
      "name": {"type": "string", "description": "Name.", "default": "", "maxLength": 180, "ui": {"label": "Name", "widget": "text"}},
      "phoneE164": {"type": "string", "description": "Phone.", "default": "", "maxLength": 50, "ui": {"label": "Phone", "inputType": "tel"}},
      "email": {"type": "string", "description": "Email.", "default": "", "maxLength": 320, "ui": {"label": "Email", "inputType": "email"}},
      "location": {"type": "string", "description": "Location.", "default": "", "maxLength": 120, "ui": {"label": "Location", "widget": "text"}},
      "availability": {
        "type": "string",
        "description": "Availability.",
        "default": "open",
        "enum": ["open", "in_conversation", "unavailable"],
        "ui": {"label": "Availability", "widget": "select", "labels": {"open": "Open to work", "in_conversation": "In conversation", "unavailable": "Unavailable"}}
      },
      "tags": {
        "type": "array",
        "description": "General candidate tags, not limited to skills.",
        "default": [],
        "items": {"type": "string", "description": "Tag.", "default": "", "maxLength": 120, "ui": {"label": "Tag", "widget": "text"}},
        "ui": {"label": "Tags", "widget": "tags", "separator": ","}
      },
      "resume": resumeSchema
    }, ["name", "phoneE164", "email", "location", "availability", "tags", "resume"]),
    "pending": {"type": "boolean", "description": "Whether a submission is running."},
    "error": {"type": "string", "description": "Visible form error."},
    "options": {"type": "object", "description": "Choices currently loaded by the controls.", "additionalProperties": true}
  }, ["values", "pending", "error", "options"])
} satisfies PageView;
