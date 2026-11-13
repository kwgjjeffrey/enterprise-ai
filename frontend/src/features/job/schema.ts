import { jobViews } from "./form.schema";
import type { PageSchema } from "../../lib/pages/schema";

/** Job page behavior and published semantics are derived from this declaration. */
export const jobPage = {
  screen:"job-list",
  asset_path: "recruitment/jobs", display_name: "Jobs",
  description: "Browse recruiting positions, search jobs and filter their status in the requesting browser tab.",
  default_view: "list",
  invocation: { kind: "page", target: "recruitment", route: "/jobs", handler: "job" },
  views: {
    ...jobViews,
    list: {
      description: "Search positions and filter draft, open or closed jobs. Read the actual loaded jobs. Parameters update current filters; null resets a filter.",
      params: {
        type: "object", description: "Job list filters.", required: [], additionalProperties: false,
        properties: {
          q: { type: "string", description: "Search job title, department and location.", maxLength: 120, default: "", ui: { label: "Search jobs", widget: "search", placeholder: "Search jobs…" } },
          status: { type: ["string", "null"], description: "Internal recruiting status. Null clears this filter.", enum: [null, "draft", "open", "closed"], default: null,
            ui: { label: "Status", widget: "select", labels: { draft: "Draft", open: "Open", closed: "Closed" } } },
        },
      },
      returns: {
        type: "object", description: "Jobs loaded by the current list query.", required: ["total", "visibleCount", "items"], additionalProperties: false,
        properties: {
          total: { type: "integer", description: "Number of matching jobs." }, visibleCount: { type: "integer", description: "Number of rows displayed." },
          items: { type: "array", description: "Loaded job rows in table order.", items: {
            type: "object", description: "Job shown in the list.", required: ["id", "title", "department", "location", "employmentType", "status"], additionalProperties: false,
            properties: {
              id: { type: "string", description: "Job identifier." }, title: { type: "string", description: "Job title." },
              department: { type: "string", description: "Hiring department." }, location: { type: "string", description: "Work location." },
              employmentType: { type: "string", description: "Employment type." }, status: { type: "string", description: "Internal recruiting status.", enum: ["draft", "open", "closed"] },
            },
          } },
        },
      },
    },
  },
} as const satisfies PageSchema;

export const jobStatuses = Object.entries(jobPage.views.list.params.properties.status.ui.labels).map(([value, label]) => ({ value, label }));
export type JobStatus = Exclude<typeof jobPage.views.list.params.properties.status.enum[number], null>;
