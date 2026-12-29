import { choice, formView, identifier, integer, list, object, text, temporal, selectFields } from "../../lib/pages/fields";
import type { FieldSchema, PageView } from "../../lib/pages/schema";
import { activityTabs, recommendations, testStatuses, offerStatuses } from "./api";
import {savePeopleToJob} from "@/lib/pages/people";
const labels=(options:ReadonlyArray<{value:string;label:string}>)=>Object.fromEntries(options.map(item=>[item.value,item.label]));
export const activityRecord=object("Loaded recruiting activity.",{
  id:{type:"string",description:"Activity identifier."},applicationId:{type:"string",description:"Application identifier."},kind:text("Activity kind"),title:text("Activity title"),
  notes:text("Notes",12000),arrangementId:{type:["string","null"],description:"Related interview arrangement."},createdAt:integer("Creation time, as a Unix timestamp in milliseconds."),
  outcome:text("Result"),status:text("Status"),reviewer:text("Reviewer"),reviewerId:{type:["string","null"],description:"Reviewer account."},
  reasons:{type:"array",description:"Evaluation reasons.",items:text("Reason",120)},score:{type:["integer","null"],description:"Score out of 100."},
  interviewerId:{type:["string","null"],description:"Registered interviewer account, if linked."},interviewer:text("Interviewer",120),scheduledAt:integer("Scheduled start, as a Unix timestamp in milliseconds."),occurredAt:integer("Interview occurrence, as a Unix timestamp in milliseconds."),location:text("Meeting location",500),mode:text("Interview format"),endsAt:{type:["integer","null"],description:"Scheduled end, as a Unix timestamp in milliseconds."},timeZone:text("Time zone"),building:text("Building"),floor:text("Floor"),meetingRoom:text("Meeting room"),minutes:text("Interview minutes",12000),terms:text("Offer terms",12000),
},["id","applicationId","kind","title","notes","arrangementId","createdAt"]);
export const pendingRecord=object("Pending evaluation request.",{id:{type:"string",description:"Request identifier."},assigneeId:identifier(),assignee:text("Evaluator"),assignedById:identifier(),assignedBy:text("Assigned by"),createdAt:integer("Assignment time, as a Unix timestamp in milliseconds.")});
const reasonField:FieldSchema={type:"array",description:"Evaluation reasons; choose presets or add custom reasons.",default:[],items:text("Reason",120),ui:{label:"Reasons",widget:"multi-choice",optionsFrom:"reasons"}};
export const activityForms:Record<string,{fields:Record<string,FieldSchema>;required:string[];label:string}>={
  resume_evaluation:{label:"Resume evaluation",fields:{outcome:choice("Decision",{yes:"Yes",no:"No"},"","pills"),reasons:reasonField,notes:text("Notes",12000,{ui:{label:"Notes",widget:"textarea"}})},required:["outcome"]},
  test:{label:"Test",fields:{status:choice("Result",labels(testStatuses),"pending","pills"),score:{type:["integer","null"],description:"Optional score, out of 100.",default:null,minimum:0,maximum:100,semantic:{range:{min:0,max:100},unit:"points out of 100"},ui:{label:"Score (optional)"}}},required:[]},
  interview_arrangement:{label:"Interview arrangement",fields:{
    saveToJob:savePeopleToJob("interviewer"),
    mode:{...choice("Interview format",{on_site:"On site",remote:"Remote"},"on_site"),ui:{label:"Interview format",widget:"tabs",labels:{on_site:"On site",remote:"Remote"}}},
    interviewer:text("Interviewer",120,{ui:{label:"Interviewer",widget:"select",optionsFrom:"interviewers"}}),
    date:temporal("Date","date"),timeZone:text("Time zone",120,{ui:{label:"Time zone",widget:"select",optionsFrom:"timeZones"}}),
    startTime:temporal("Start time","time"),endTime:temporal("End time","time"),
    building:text("Building",180,{ui:{label:"Building",widget:"select",optionsFrom:"buildings"}}),floor:text("Floor",180,{ui:{label:"Floor",widget:"select",optionsFrom:"floors"}}),
    meetingRoom:text("Meeting room",180,{ui:{label:"Meeting room",widget:"select",optionsFrom:"rooms"}}),location:text("Venue",500),
  },required:["interviewer","date","timeZone","startTime","endTime"]},
  interview:{label:"Interview feedback",fields:{outcome:{...choice("Result",labels(recommendations)),ui:{label:"Result",widget:"radio",labels:labels(recommendations)}},notes:text("Feedback",12000,{ui:{label:"Feedback",widget:"textarea"}}),interviewer:text("Interviewer",120,{ui:{label:"Interviewer",widget:"select",optionsFrom:"interviewers"}})},required:["interviewer","outcome"]},
  offer:{label:"Offer",fields:{status:choice("Status",labels(offerStatuses),"draft","pills"),terms:text("Offer terms",12000,{ui:{label:"Offer terms",widget:"textarea"}})},required:[]},
};
export const applicationRoute="/recruitment/applications/:applicationId/talent/:id";
const locationFields={id:identifier("Talent identifier"),applicationId:identifier("Application identifier")};
const activityGroups:Record<string,string>={resume_evaluation:"Resume evaluation",test:"Assessment",interview:"Interviews",offer:"Offer"};
const activityObservationFields:Record<string,string[]>={
  resume_evaluation:["outcome","reviewer","reviewerId","reasons"],test:["status","score"],offer:["status","terms"],
  interview:["status","outcome","interviewer","interviewerId","scheduledAt","endsAt","occurredAt","timeZone","mode","building","floor","meetingRoom","location"],
};
export function activityObservation(tab:string) {
  const record=selectFields(activityRecord,["id","applicationId","kind","title","notes","arrangementId","createdAt",...activityObservationFields[tab]],"Records displayed in this activity tab.");
  const choices=activityForms[tab]?.fields??{};
  const meanings=Object.fromEntries(["outcome","status"].filter(key=>choices[key]).map(key=>[key,choices[key]]));
  return {...record,properties:{...record.properties,...meanings,kind:{...record.properties.kind,enum:tab==="interview"?["interview_arrangement","interview"]:[tab]}}};
}
