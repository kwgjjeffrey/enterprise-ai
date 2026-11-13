import { formView, identifier, integer, list, object, optionalObject, savedResult, text, choice } from "../../lib/pages/fields";
import type { PageSchema, FieldSchema } from "../../lib/pages/schema";
import { resumeSchema, talentRecord } from "../talent/resume.schema";
export const leadFields = {
  name:text("Name"),headline:text("Role"),company:text("Company"),location:text("Location",120),
  email:text("Email",320,{ui:{label:"Email",inputType:"email"}}),phoneE164:text("Phone (optional)",50,{ui:{label:"Phone (optional)",inputType:"tel"}}),
  source:text("Source"),resume:resumeSchema,
};
export const noteRecord = object("Communication note.",{
  id:{type:"string",description:"Note identifier."},author:text("Author",120),body:text("Note",12000),createdAt:integer("Creation timestamp in milliseconds."),
  updatedAt:integer("Update timestamp in milliseconds."),sourceLeadId:{type:["string","null"],description:"Lead from which this note was copied."},
  sourceCreatedAt:{type:["integer","null"],description:"Original Lead note timestamp."},
},["id","author","body","createdAt"]);
export const leadRecord=object("Actual loaded Lead.",{
  id:{type:"string",description:"Lead identifier."},...leadFields,
  phoneE164:{...leadFields.phoneE164,type:["string","null"]},convertedTalentId:{type:["string","null"],description:"Linked Talent after conversion."},
  convertedAt:{type:["integer","null"],description:"Conversion timestamp."},notes:list("Lead notes. Locked after conversion.",noteRecord),
},["id","name","headline","company","location","email","phoneE164","source","resume","convertedTalentId","convertedAt"]);
const noteFields={id:identifier("Lead identifier"),noteId:identifier("Existing note identifier; empty creates a new note"),body:text("Note",12000,{ui:{label:"Note",widget:"textarea"}}),author:text("Author (optional)",120)};
export const leadPage: PageSchema={
  screen:"lead-list",asset_path:"recruitment/leads",display_name:"Leads",description:"Browse and edit recruiting leads, record communication and convert a lead to Talent.",default_view:"list",
  invocation:{kind:"page",target:"recruitment",route:"/leads",handler:"lead"},
  views:{
    list:{description:"Search leads and filter open or converted leads. Read the editable grid rows.",query:["q","status"],
      params:object("Lead filters.",{q:text("Search leads",120,{ui:{label:"Search leads",widget:"search",placeholder:"Search leads…"}}),
        status:{type:["string","null"],description:"Lead conversion status.",enum:[null,"open","converted"],default:null,ui:{label:"Status",widget:"select",labels:{open:"Open",converted:"Converted"}}}},[]),
      returns:object("Loaded grid rows.",{items:list("Visible Lead rows.",leadRecord),total:integer("Matching rows."),visibleCount:integer("Displayed rows.")})},
    detail:{screen:"lead-profile",description:"Read Lead contact data, structured resume, conversion link and communication notes.",route:"/leads/:id",query:[],
      params:object("Lead location.",{id:identifier("Lead identifier")},["id"]),returns:object("Loaded Lead.",{record:leadRecord})},
    new:formView("Create a Lead. Phone is optional.", "/leads/new",leadFields,["name"],{screen:"lead-editor"}),
    edit:formView("Edit Lead contact details and structured resume.", "/leads/:id/edit",{id:identifier("Lead identifier"),...leadFields},["id","name"],{screen:"lead-editor"}),
    convert:formView("Convert the Lead to Talent using a phone value. Existing Talent is reused by phone; Lead notes are snapshotted and locked.", "/leads/:id",{
      id:identifier("Lead identifier"),phoneE164:text("Phone for Talent",50,{ui:{label:"Phone for Talent",inputType:"tel"}}),
      experienceYears:{type:"integer",description:"Years of experience.",default:0,minimum:0,maximum:60,ui:{label:"Years of experience"}},
      availability:choice("Availability",{open:"Open to work",in_conversation:"In conversation",unavailable:"Unavailable"},"in_conversation"),
    },["id","phoneE164"],{screen:"lead-profile",navigation:{panel:"convert"}}),
    notes:formView("Create or edit a communication note on an unconverted Lead. Converted notes are immutable.", "/leads/:id",noteFields,["id","body"],{
      screen:"lead-profile",navigation:{panel:"notes"},query:["noteId"],returns:object("Actual notes and the visible note editor.",{
        values:object("Current note draft.",noteFields),pending:{type:"boolean",description:"Submission in progress."},error:text("Visible error"),
        notes:list("Actual Lead notes.",noteRecord),writable:{type:"boolean",description:"Whether notes remain editable."},
      }),
    }),
  },
};
export const talentNotesView = formView("Read communication history and related Leads; add a new Talent note.", "/talent/:id",{
  id:identifier("Talent identifier"),body:text("Note",12000,{ui:{label:"Note",widget:"textarea",placeholder:"Record a conversation or follow-up…"}}),
},["id","body"],{screen:"talent-profile",navigation:{tab:"notes"},returns:object("Actual Talent notes and draft.",{
  values:object("Current note draft.",{id:identifier(),body:text("Note",12000)}),pending:{type:"boolean",description:"Submission in progress."},error:text("Visible error"),
  notes:list("Loaded communication history including Lead snapshots.",noteRecord),leads:list("Related Lead sources.",leadRecord),
})});
