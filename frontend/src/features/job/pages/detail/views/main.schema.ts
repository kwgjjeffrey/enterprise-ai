/** The live page/form contract; UI and Agent bindings consume this same declaration. */
import type {PageView} from "@/lib/pages/schema";
import {object} from "@/lib/pages/fields";
import {jobRecord} from "@/features/job/record.schema";
import {pipelineCounts} from "@/features/application/record.schema";
export const surface = {
  "screen": "job-detail",
  "description": "Read the actual job definition and hiring requirements.",
  "route": "/recruitment/jobs/:id",
  "query": [],
  "params": object("Job location.", {
    "id": {
      "type": "string",
      "description": "Job identifier.",
      "default": "",
      "maxLength": 36,
      "ui": {"label": "Job identifier", "widget": "hidden"},
      "pattern": "^$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
    }
  }, ["id"]),
  "returns": object("Loaded job definition.", {"record": jobRecord, "pipeline": pipelineCounts}, ["record", "pipeline"])
} satisfies PageView;
