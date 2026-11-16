/** The live page/form contract; UI and Agent bindings consume this same declaration. */
import type {PageView} from "@/lib/pages/schema";
import {object} from "@/lib/pages/fields";
export const surface = {
  "description": "Search names, companies, roles and resume text. Combine location, availability and minimum experience filters. Read the loaded candidate rows and pagination. Parameters update the current filters; null resets a filter.",
  "resetOnChange": ["page"],
  "params": object("Talent list filters and pagination.", {
    "q": {
      "type": "string",
      "description": "Search candidate names, companies, roles and resume text.",
      "maxLength": 120,
      "default": "",
      "ui": {"label": "Search candidates", "widget": "search", "placeholder": "Search candidates…"}
    },
    "availability": {
      "type": ["string", "null"],
      "description": "Candidate availability. Null clears this filter.",
      "enum": [null, "open", "in_conversation", "unavailable"],
      "default": null,
      "ui": {"label": "Availability", "widget": "select", "labels": {"open": "Open to work", "in_conversation": "In conversation", "unavailable": "Unavailable"}}
    },
    "location": {
      "type": "string",
      "description": "Exact location, for example London, UK. Empty string clears this filter.",
      "maxLength": 100,
      "default": "",
      "ui": {"label": "Location", "widget": "select", "optionsFrom": "locations"}
    },
    "minExperience": {
      "type": ["integer", "null"],
      "description": "Minimum years of experience, including values outside the suggested UI presets. Null clears this filter.",
      "minimum": 0,
      "maximum": 60,
      "default": null,
      "semantic": {"range": {"min": 0}, "unit": "years"},
      "ui": {
        "label": "Experience",
        "widget": "select",
        "options": [{"value": 3, "label": "3+ years"}, {"value": 5, "label": "5+ years"}, {"value": 8, "label": "8+ years"}, {"value": 10, "label": "10+ years"}]
      }
    },
    "page": {
      "type": "integer",
      "description": "One-based result page. Changing filters resets this to 1.",
      "minimum": 1,
      "maximum": 10000,
      "default": 1,
      "ui": {"label": "Page", "widget": "hidden"}
    }
  }, []),
  "returns": object("The actual loaded list; only the current page of candidates is returned.", {
    "options": object("Locations currently available in the Location control.", {
      "locations": {
        "type": "array",
        "description": "Available locations.",
        "items": object("Location choice.", {"value": {"type": "string", "description": "Location to assign."}, "label": {"type": "string", "description": "Location shown by the control."}}, ["value", "label"])
      }
    }, ["locations"]),
    "total": {"type": "integer", "description": "Total candidates matching the current filters."},
    "page": {"type": "integer", "description": "Actual one-based page returned by the server."},
    "visibleCount": {"type": "integer", "description": "Number of candidate rows on the current page."},
    "items": {
      "type": "array",
      "description": "Loaded candidate rows, in the same order as the table.",
      "items": object("Candidate overview, recent work and education.", {
        "id": {"type": "string", "description": "Candidate identifier."},
        "name": {"type": "string", "description": "Candidate name."},
        "experienceYears": {"type": "integer", "description": "Years of work experience."},
        "tags": {"type": "array", "description": "General candidate tags, not limited to skills.", "items": {"type": "string", "description": "Candidate tag."}},
        "recentWork": {
          "type": "array",
          "description": "Most recent two companies and roles.",
          "items": object("Work entry.", {"company": {"type": "string", "description": "Company."}, "role": {"type": "string", "description": "Role."}}, ["company", "role"])
        },
        "education": {
          "type": "array",
          "description": "Schools and fields of study.",
          "items": object("Education entry.", {"school": {"type": "string", "description": "School."}, "field": {"type": "string", "description": "Field of study."}}, ["school", "field"])
        }
      }, ["id", "name", "experienceYears", "tags", "recentWork", "education"])
    }
  }, ["total", "page", "visibleCount", "items", "options"])
} satisfies PageView;
