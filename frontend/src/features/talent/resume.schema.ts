import { object, text } from "../../lib/pages/fields";
import type { FieldSchema } from "../../lib/pages/schema";
export const resumeSchema: FieldSchema = {
  ...object("Structured resume.", {
    summary: text("Summary", 12000, { ui: { label: "Summary", widget: "textarea" } }),
    skills: { type: "array", description: "Resume skills.", default: [], items: text("Skill", 120), ui: { label: "Skills (one per line)", widget: "tags" } },
    experience: { type: "array", description: "Work history, most recent first.", default: [], ui: { label: "Experience", addLabel: "Add experience", removeLabel: "Remove experience" },
      items: object("Work experience.", {
        role: text("Role"), company: text("Company"), start: text("Start month", 40, { ui: { label: "Start month", widget: "month" } }),
        end: { type: ["string", "null"], description: "End date, or null for the current role.", default: null, maxLength: 40, ui: { label: "End month", widget: "month" } },
        description: text("Description", 12000, { ui: { label: "Description", widget: "textarea" } }),
      }),
    },
    education: { type: "array", description: "Education history.", default: [], ui: { label: "Education", addLabel: "Add education", removeLabel: "Remove education" },
      items: object("Education entry.", { school: text("School"), degree: text("Degree"), field: text("Field"), graduationYear: { type: "integer", description: "Graduation year.", default: 0, minimum: 0, maximum: 9999, ui: { label: "Graduation year" } } }),
    },
  }),
  default: { summary: "", skills: [], experience: [], education: [] }, ui: { label: "Structured resume" },
};
export const talentFields = {
  name: text("Name"), phoneE164: text("Phone", 50, { ui: { label: "Phone", inputType: "tel" } }),
  email: text("Email", 320, { ui: { label: "Email", inputType: "email" } }),
  headline: text("Role"), company: text("Company"), location: text("Location", 120),
  experienceYears: { type: "integer", description: "Years of experience.", default: 0, minimum: 0, maximum: 60, ui: { label: "Years of experience" } } as FieldSchema,
  availability: { type: "string", description: "Availability.", default: "open", enum: ["open","in_conversation","unavailable"], ui: { label: "Availability", widget: "select", labels: { open: "Open to work", in_conversation: "In conversation", unavailable: "Unavailable" } } } as FieldSchema,
  tags: { type: "array", description: "General candidate tags, not limited to skills.", default: [], items: text("Tag",120), ui: { label: "Tags (comma separated)", widget: "tags", separator: "," } } as FieldSchema,
  resume: resumeSchema,
};
export const talentRecord = object("Loaded Talent profile.", { id: { type: "string", description: "Talent identifier." }, ...talentFields, email: { ...talentFields.email, type: ["string", "null"] } });
