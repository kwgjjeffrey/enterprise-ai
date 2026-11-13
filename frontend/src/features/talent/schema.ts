import { talentNotesView } from "../lead/schema";
import { talentViews } from "./form.schema";
import type { PageSchema } from "../../lib/pages/schema";

/** Authoring source for Talent page inputs, UI hints, observation and invocation. */
export const talentPage = {
  screen: "talent-list",
  asset_path: "recruitment/talent",
  display_name: "Talent Pool",
  description: "Browse candidate profiles, search and filter the talent pool in the requesting browser tab.",
  default_view: "list",
  invocation: { kind: "page", target: "recruitment", route: "/talent", handler: "talent" },
  views: {
    ...talentViews,
    notes: talentNotesView,
    list: {
      description: "Search names, companies, roles and resume text. Combine location, availability and minimum experience filters. Read the loaded candidate rows and pagination. Parameters update the current filters; null resets a filter.",
      resetOnChange: ["page"],
      params: {
        type: "object", description: "Talent list filters and pagination.", required: [], additionalProperties: false,
        properties: {
          q: { type: "string", description: "Search candidate names, companies, roles and resume text.", maxLength: 120, default: "", ui: { label: "Search candidates", widget: "search", placeholder: "Search candidates…" } },
          availability: { type: ["string", "null"], description: "Candidate availability. Null clears this filter.", enum: [null, "open", "in_conversation", "unavailable"], default: null,
            ui: { label: "Availability", widget: "select", labels: { open: "Open to work", in_conversation: "In conversation", unavailable: "Unavailable" } } },
          location: { type: "string", description: "Exact location, for example London, UK. Empty string clears this filter.", maxLength: 100, default: "", ui: { label: "Location", widget: "select", optionsFrom: "locations" } },
          minExperience: { type: ["integer", "null"], description: "Minimum years of experience, including values outside the suggested UI presets. Null clears this filter.", minimum: 0, maximum: 60, default: null,
            ui: { label: "Experience", widget: "select", options: [{ value: 3, label: "3+ years" }, { value: 5, label: "5+ years" }, { value: 8, label: "8+ years" }, { value: 10, label: "10+ years" }] } },
          page: { type: "integer", description: "One-based result page. Changing filters resets this to 1.", minimum: 1, maximum: 10000, default: 1, ui: { label: "Page", widget: "hidden" } },
        },
      },
      returns: {
        type: "object", description: "The actual loaded list; only the current page of candidates is returned.", required: ["total", "page", "visibleCount", "items"], additionalProperties: false,
        properties: {
          total: { type: "integer", description: "Total candidates matching the current filters." },
          page: { type: "integer", description: "Actual one-based page returned by the server." },
          visibleCount: { type: "integer", description: "Number of candidate rows on the current page." },
          items: { type: "array", description: "Loaded candidate rows, in the same order as the table.", items: {
            type: "object", description: "Candidate overview, recent work and education.", required: ["id", "name", "experienceYears", "tags", "recentWork", "education"], additionalProperties: false,
            properties: {
              id: { type: "string", description: "Candidate identifier." }, name: { type: "string", description: "Candidate name." },
              experienceYears: { type: "integer", description: "Years of work experience." },
              tags: { type: "array", description: "General candidate tags, not limited to skills.", items: { type: "string", description: "Candidate tag." } },
              recentWork: { type: "array", description: "Most recent two companies and roles.", items: { type: "object", description: "Work entry.", required: ["company", "role"], additionalProperties: false, properties: { company: { type: "string", description: "Company." }, role: { type: "string", description: "Role." } } } },
              education: { type: "array", description: "Schools and fields of study.", items: { type: "object", description: "Education entry.", required: ["school", "field"], additionalProperties: false, properties: { school: { type: "string", description: "School." }, field: { type: "string", description: "Field of study." } } } },
            },
          } },
        },
      },
    },
  },
} as const satisfies PageSchema;

export const availabilityLabel = talentPage.views.list.params.properties.availability.ui.labels;
export type Availability = keyof typeof availabilityLabel;
