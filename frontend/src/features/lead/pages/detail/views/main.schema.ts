/** The live page/form contract; UI and Agent bindings consume this same declaration. */
import type {PageView} from "@/lib/pages/schema";
import {object} from "@/lib/pages/fields";
import {leadDetailRecord} from "@/features/lead/record.schema";
export const surface = {
  "screen": "lead-profile",
  "description": "Read Lead contact data, conversion link and communication notes. Open Edit Lead for the structured resume.",
  "route": "/recruitment/leads/:id",
  "query": [],
  "params": object("Lead location.", {
    "id": {
      "type": "string",
      "description": "Lead identifier.",
      "default": "",
      "maxLength": 36,
      "ui": {"label": "Lead identifier", "widget": "hidden"},
      "pattern": "^$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
    }
  }, ["id"]),
  "returns": object("Loaded Lead.", {"record": leadDetailRecord}, ["record"])
} satisfies PageView;
