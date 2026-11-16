/** The live page/form contract; UI and Agent bindings consume this same declaration. */
import type {PageView} from "@/lib/pages/schema";
import {object} from "@/lib/pages/fields";
import {talentResumeRecord} from "@/features/talent/resume.schema";
import {applicationOption} from "@/features/application/record.schema";
export const surface = {
  "screen": "talent-profile",
  "description": "Candidate resume, contacts and selected Application. Change stage only with action change_stage.",
  "route": "/talent/:id",
  "aliases": ["/applications/:applicationId/talent/:id", "/talent/:id/applications/:applicationId"],
  "query": ["applicationId"],
  "mode": "form",
  "params": object("Application location and stage selection.", {
    "id": {
      "type": "string",
      "description": "Talent identifier.",
      "default": "",
      "maxLength": 36,
      "ui": {"label": "Talent identifier", "widget": "hidden"},
      "semantic": {"reference": "recruitment/talent/detail"},
      "pattern": "^$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
    },
    "applicationId": {
      "type": "string",
      "description": "Application identifier.",
      "default": "",
      "maxLength": 36,
      "ui": {"label": "Application identifier", "widget": "hidden"},
      "semantic": {"reference": "recruitment/applications/detail"},
      "pattern": "^$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
    },
    "stage": {
      "type": "string",
      "description": "Application stage.",
      "enum": ["applied", "screening", "assessment", "interview", "offer", "hired", "rejected", "withdrawn"],
      "default": "applied",
      "ui": {
        "label": "Application stage",
        "widget": "select",
        "labels": {
          "applied": "Applied",
          "screening": "Screening",
          "assessment": "Assessment",
          "interview": "Interview",
          "offer": "Offer",
          "hired": "Hired",
          "rejected": "Rejected",
          "withdrawn": "Withdrawn"
        }
      }
    }
  }, ["id"]),
  "returns": object("Actual candidate and selected recruiting flow.", {
    "record": talentResumeRecord,
    "application": {
      "type": ["object", "null"],
      "description": "The candidate, job and current recruiting stage shown by the page.",
      "properties": {
        "id": {"type": "string", "description": "Application to open.", "semantic": {"reference": "recruitment/talent/detail"}},
        "talentId": {
          "type": "string",
          "description": "Candidate whose application this is.",
          "default": "",
          "maxLength": 36,
          "ui": {"label": "Candidate whose application this is", "widget": "hidden"},
          "semantic": {"reference": "recruitment/talent/detail"},
          "pattern": "^$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
        },
        "talentName": {"type": "string", "description": "Candidate name.", "default": "", "maxLength": 180, "ui": {"label": "Candidate name", "widget": "text"}},
        "jobId": {
          "type": "string",
          "description": "Job this candidate is being considered for.",
          "default": "",
          "maxLength": 36,
          "ui": {"label": "Job this candidate is being considered for", "widget": "hidden"},
          "semantic": {"reference": "recruitment/jobs/detail"},
          "pattern": "^$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
        },
        "jobTitle": {"type": "string", "description": "Job title.", "default": "", "maxLength": 180, "ui": {"label": "Job title", "widget": "text"}},
        "stage": {
          "type": "string",
          "description": "Current recruiting stage.",
          "enum": ["applied", "screening", "assessment", "interview", "offer", "hired", "rejected", "withdrawn"],
          "default": "applied",
          "ui": {
            "label": "Current recruiting stage",
            "widget": "select",
            "labels": {
              "applied": "Applied",
              "screening": "Screening",
              "assessment": "Assessment",
              "interview": "Interview",
              "offer": "Offer",
              "hired": "Hired",
              "rejected": "Rejected",
              "withdrawn": "Withdrawn"
            }
          }
        }
      },
      "required": ["id", "talentId", "talentName", "jobId", "jobTitle", "stage"],
      "additionalProperties": false
    },
    "applications": {"type": "array", "description": "Jobs available in the Application selector.", "items": applicationOption}
  }, ["record", "application", "applications"]),
  "actions": {
    "change_stage": {
      "requires": ["applicationId", "stage"],
      "label": "Change stage",
      "description": "Persist the selected stage using the same concurrency-checked handler as the stage control.",
      "returns": object("Persisted record returned by the same action used by the page button.", {"id": {"type": "string", "description": "Persisted record identifier."}}, ["id"])
    }
  }
} satisfies PageView;
