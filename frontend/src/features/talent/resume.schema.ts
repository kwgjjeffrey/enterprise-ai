import { object, text, selectFields } from "../../lib/pages/fields";
import type { FieldSchema } from "../../lib/pages/schema";
export const resumeSchema: FieldSchema = {
  ...object("Structured resume.", {
    summary: text("Summary", 12000, { ui: { label: "Summary", widget: "textarea" } }),
    skills: { type: "array", description: "Resume skills.", default: [], items: text("Skill", 120), ui: { label: "Skills", widget: "tags" } },
    experience: { type: "array", description: "Work history, most recent first.", default: [], ui: { label: "Experience", addLabel: "Add experience", removeLabel: "Remove experience" },
      items: object("Work experience.", {
        role: text("Role"), company: text("Company"), start: text("Start month", 40, { ui: { label: "Start month", widget: "month" } }),
        end: { type: ["string", "null"], description: "End date, or null for the current role.", default: null, maxLength: 40, ui: { label: "End month", widget: "month" } },
        description: text("Description", 12000, { ui: { label: "Description", widget: "textarea" } }),
      }),
    },
    education: { type: "array", description: "Education history.", default: [], ui: { label: "Education", addLabel: "Add education", removeLabel: "Remove education" },
      items: object("Education entry.", { school: text("School"), degree: text("Degree"), field: text("Field"), graduationYear: { type: "integer", description: "Graduation year.", default: 0, minimum: 0, maximum: 9999, ui: { label: "Graduation year" } },
        start: {type:["string","null"],description:"Education start date, if known.",default:null,maxLength:40,ui:{label:"Start month",widget:"month",allowPresent:false}},
        end: {type:["string","null"],description:"Education end date, if known.",default:null,maxLength:40,ui:{label:"End month",widget:"month",allowPresent:false}},
        description: text("Description",12000,{ui:{label:"Description",widget:"textarea"}}),
      }, ["school","degree","field","graduationYear"]),
    },
    projects: {type:"array",description:"Projects and their original descriptions and achievements.",default:[],ui:{label:"Projects",addLabel:"Add project",removeLabel:"Remove project"},
      items:object("Project.",{
        name:text("Project name"),
        description:text("Description",12000,{ui:{label:"Description",widget:"textarea"}}),
        achievements:text("Achievements",12000,{ui:{label:"Achievements",widget:"textarea"}}),
        start:{type:["string","null"],description:"Project start date, if known.",default:null,maxLength:40,ui:{label:"Start month",widget:"month",allowPresent:false}},
        end:{type:["string","null"],description:"Project end date, if known.",default:null,maxLength:40,ui:{label:"End month",widget:"month",allowPresent:false}},
      }),
    },
  },["summary","skills","experience","education"]),
  default: { summary: "", skills: [], experience: [], education: [] }, ui: { label: "Structured resume" },
};
export const talentFields = {
  name: text("Name"), phoneE164: text("Phone", 50, { ui: { label: "Phone", inputType: "tel" } }),
  email: text("Email", 320, { ui: { label: "Email", inputType: "email" } }),
  location: text("Location", 120),
  availability: { type: "string", description: "Availability.", default: "open", enum: ["open","in_conversation","unavailable"], ui: { label: "Availability", widget: "select", labels: { open: "Open to work", in_conversation: "In conversation", unavailable: "Unavailable" } } } as FieldSchema,
  tags: { type: "array", description: "General candidate tags, not limited to skills.", default: [], items: text("Tag",120), ui: { label: "Tags", widget: "tags", separator: "," } } as FieldSchema,
  resume: resumeSchema,
};
export const talentRecord = object("Loaded Talent profile.", {
  id: { type: "string", description: "Talent identifier." }, ...talentFields,
  headline: { type: "string", description: "Role derived from the latest work experience; current roles first, then end month and start month descending." },
  company: { type: "string", description: "Company from the same work experience as the derived role." },
  experienceYears: { type: "integer", description: "Completed years from the union of dated work periods, excluding gaps, overlaps and future months." },
  email: { ...talentFields.email, type: ["string", "null"] },
});

/** Only fields visible in the profile header and Resume tab. General tags are edited separately. */
export const talentResumeRecord=selectFields(talentRecord,Object.keys(talentRecord.properties),"Candidate header, general tags, contacts and displayed resume.");
