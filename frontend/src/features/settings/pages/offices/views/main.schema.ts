/** The live page/form contract; UI and Agent bindings consume this same declaration. */
import type {PageView} from "@/lib/pages/schema";
import {object} from "@/lib/pages/fields";
export const surface = {
  "description": "Manage shared office locations. Names must be unique within their parent. Save explicitly to update interview scheduling choices.",
  "route": "/recruitment/settings",
  "mode": "form",
  "query": [],
  "params": object("Editable draft and record location.", {
    "offices": {
      "type": "array",
      "description": "Buildings",
      "items": object("Building", {
        "name": {"type": "string", "description": "Building name.", "default": "", "maxLength": 180, "ui": {"label": "Building name", "widget": "text"}},
        "address": {"type": "string", "description": "Address.", "default": "", "maxLength": 500, "ui": {"label": "Address", "widget": "text"}},
        "floors": {
          "type": "array",
          "description": "Floors",
          "items": object("Floor", {
            "name": {"type": "string", "description": "Floor name.", "default": "", "maxLength": 180, "ui": {"label": "Floor name", "widget": "text"}},
            "rooms": {
              "type": "array",
              "description": "Meeting rooms",
              "items": {"type": "string", "description": "Meeting room.", "default": "", "maxLength": 180, "ui": {"label": "Meeting room", "widget": "text"}},
              "maxItems": 200,
              "uniqueItems": true,
              "ui": {"label": "Meeting rooms", "widget": "tags"}
            }
          }, ["name", "rooms"]),
          "maxItems": 100,
          "ui": {"label": "Floors", "addLabel": "Add floor", "removeLabel": "Remove floor"}
        }
      }, ["name", "address", "floors"]),
      "maxItems": 100,
      "default": [],
      "ui": {"label": "Buildings", "addLabel": "Add building", "removeLabel": "Remove building"}
    }
  }, []),
  "actions": {
    "save": {
      "label": "Save office settings",
      "description": "Persist buildings, addresses, floors and meeting rooms. Rejects concurrent edits; reload on conflict.",
      "returns": object("Saved office configuration.", {
        "offices": {
          "type": "array",
          "description": "Buildings",
          "items": object("Building", {
            "name": {"type": "string", "description": "Building name.", "default": "", "maxLength": 180, "ui": {"label": "Building name", "widget": "text"}},
            "address": {"type": "string", "description": "Address.", "default": "", "maxLength": 500, "ui": {"label": "Address", "widget": "text"}},
            "floors": {
              "type": "array",
              "description": "Floors",
              "items": object("Floor", {
                "name": {"type": "string", "description": "Floor name.", "default": "", "maxLength": 180, "ui": {"label": "Floor name", "widget": "text"}},
                "rooms": {
                  "type": "array",
                  "description": "Meeting rooms",
                  "items": {"type": "string", "description": "Meeting room.", "default": "", "maxLength": 180, "ui": {"label": "Meeting room", "widget": "text"}},
                  "maxItems": 200,
                  "uniqueItems": true,
                  "ui": {"label": "Meeting rooms", "widget": "tags"}
                }
              }, ["name", "rooms"]),
              "maxItems": 100,
              "ui": {"label": "Floors", "addLabel": "Add floor", "removeLabel": "Remove floor"}
            }
          }, ["name", "address", "floors"]),
          "maxItems": 100,
          "default": [],
          "ui": {"label": "Buildings", "addLabel": "Add building", "removeLabel": "Remove building"}
        }
      }, ["offices"])
    }
  },
  "returns": object("Current form values.", {
    "values": object("Current visible draft, not yet saved.", {
      "offices": {
        "type": "array",
        "description": "Buildings",
        "items": object("Building", {
          "name": {"type": "string", "description": "Building name.", "default": "", "maxLength": 180, "ui": {"label": "Building name", "widget": "text"}},
          "address": {"type": "string", "description": "Address.", "default": "", "maxLength": 500, "ui": {"label": "Address", "widget": "text"}},
          "floors": {
            "type": "array",
            "description": "Floors",
            "items": object("Floor", {
              "name": {"type": "string", "description": "Floor name.", "default": "", "maxLength": 180, "ui": {"label": "Floor name", "widget": "text"}},
              "rooms": {
                "type": "array",
                "description": "Meeting rooms",
                "items": {"type": "string", "description": "Meeting room.", "default": "", "maxLength": 180, "ui": {"label": "Meeting room", "widget": "text"}},
                "maxItems": 200,
                "uniqueItems": true,
                "ui": {"label": "Meeting rooms", "widget": "tags"}
              }
            }, ["name", "rooms"]),
            "maxItems": 100,
            "ui": {"label": "Floors", "addLabel": "Add floor", "removeLabel": "Remove floor"}
          }
        }, ["name", "address", "floors"]),
        "maxItems": 100,
        "default": [],
        "ui": {"label": "Buildings", "addLabel": "Add building", "removeLabel": "Remove building"}
      }
    }, ["offices"]),
    "pending": {"type": "boolean", "description": "Whether a submission is running."},
    "error": {"type": "string", "description": "Visible form error."},
    "options": {"type": "object", "description": "Choices currently loaded by the controls.", "additionalProperties": true}
  }, ["values", "pending", "error", "options"])
} satisfies PageView;
