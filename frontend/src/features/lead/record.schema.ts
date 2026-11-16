import {choice,identifier,integer,list,object,text,selectFields} from "@/lib/pages/fields";
import {resumeSchema} from "../talent/resume.schema";
import {personField} from "@/lib/pages/people";
export const leadFields = {
  name:text("Name"),headline:text("Role"),company:text("Company"),location:text("Location",120),
  email:text("Email",320,{ui:{label:"Email",inputType:"email"}}),phoneE164:text("Phone (optional)",50,{ui:{label:"Phone (optional)",inputType:"tel"}}),
  source:text("Source"),ownerId:personField("Owner","Account responsible for this Lead."),resume:resumeSchema,
};
export const noteRecord = object("Communication note.",{
  id:{type:"string",description:"Note identifier."},author:text("Author",120),body:text("Note",12000),createdAt:integer("Creation timestamp in milliseconds."),
  updatedAt:integer("Update timestamp in milliseconds."),sourceLeadId:{type:["string","null"],description:"Lead from which this note was copied."},
  sourceCreatedAt:{type:["integer","null"],description:"Original Lead note time, as a Unix timestamp in milliseconds."},
},["id","author","body","createdAt"]);
export const leadRecord=object("Actual loaded Lead.",{
  id:{type:"string",description:"Lead identifier."},...leadFields,
  phoneE164:{...leadFields.phoneE164,type:["string","null"]},convertedTalentId:{type:["string","null"],description:"Linked Talent after conversion."},
  convertedAt:{type:["integer","null"],description:"Conversion time, as a Unix timestamp in milliseconds."},notes:list("Lead notes. Locked after conversion.",noteRecord),
},["id","name","headline","company","location","email","phoneE164","source","resume","convertedTalentId","convertedAt"]);
const {resume:_resume,...leadContactFields}=leadFields;
export const leadListRecord=object("Contact fields, resume preview and conversion status displayed in the grid.",{
  id:identifier("Lead to open","recruitment/leads/detail"),...leadContactFields,
  phoneE164:{...leadFields.phoneE164,type:["string","null"]},
  resumePreview:text("Structured resume preview shown in the cell",12000),
  status:choice("Lead conversion status",{open:"Open",converted:"Converted"},"open"),
});
export const relatedLeadRecord=selectFields(leadRecord,["id","name","source"],"Related Lead shown beside the communication history.");
export const leadDetailRecord=selectFields(leadRecord,["id","ownerId","name","headline","company","location","email","phoneE164","source","convertedTalentId","convertedAt","notes"],"Lead header, contact details, conversion link and communication notes.");
