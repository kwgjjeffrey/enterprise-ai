import { choice, formView, identifier, integer, list, object, text } from "../../lib/pages/fields";
import type { FieldSchema, PageView } from "../../lib/pages/schema";
import { activityTabs, recommendations, testStatuses, offerStatuses } from "./api";
const labels=(options:ReadonlyArray<{value:string;label:string}>)=>Object.fromEntries(options.map(item=>[item.value,item.label]));
export const activityRecord=object("Loaded recruiting activity.",{
  id:{type:"string",description:"Activity identifier."},applicationId:{type:"string",description:"Application identifier."},kind:text("Activity kind"),title:text("Activity title"),
  notes:text("Notes",12000),arrangementId:{type:["string","null"],description:"Related interview arrangement."},createdAt:integer("Creation timestamp."),
  outcome:text("Result"),status:text("Status"),reviewer:text("Reviewer"),reviewerId:{type:["string","null"],description:"Reviewer account."},
  reasons:{type:"array",description:"Evaluation reasons.",items:text("Reason",120)},score:{type:["integer","null"],description:"Score out of 100."},
  interviewer:text("Interviewer",120),scheduledAt:integer("Scheduled timestamp."),occurredAt:integer("Interview timestamp."),location:text("Meeting location",500),mode:text("Interview format"),endsAt:{type:["integer","null"],description:"End timestamp."},timeZone:text("Time zone"),building:text("Building"),floor:text("Floor"),meetingRoom:text("Meeting room"),minutes:text("Interview minutes",12000),terms:text("Offer terms",12000),
},["id","applicationId","kind","title","notes","arrangementId","createdAt"]);
export const pendingRecord=object("Pending evaluation request.",{id:{type:"string",description:"Request identifier."},assigneeId:identifier(),assignee:text("Evaluator"),assignedById:identifier(),assignedBy:text("Assigned by"),createdAt:integer("Assignment timestamp.")});
const reasonField:FieldSchema={type:"array",description:"Evaluation reasons; choose presets or add custom reasons.",default:[],items:text("Reason",120),ui:{label:"Reasons",widget:"multi-choice",optionsFrom:"reasons"}};
export const activityForms:Record<string,{fields:Record<string,FieldSchema>;required:string[];label:string}>={
  resume_evaluation:{label:"Resume evaluation",fields:{outcome:choice("Decision",{yes:"Yes",no:"No"},"","pills"),reasons:reasonField,notes:text("Notes",12000,{ui:{label:"Notes",widget:"textarea"}})},required:["outcome"]},
  test:{label:"Test",fields:{status:choice("Result",labels(testStatuses),"pending","pills"),score:{type:["integer","null"],description:"Optional score, out of 100.",default:null,minimum:0,maximum:100,ui:{label:"Score (optional)"}}},required:[]},
  interview_arrangement:{label:"Interview arrangement",fields:{
    mode:{...choice("Interview format",{on_site:"On site",remote:"Remote"},"on_site"),ui:{label:"Interview format",widget:"tabs",labels:{on_site:"On site",remote:"Remote"}}},
    interviewer:text("Interviewer",120,{ui:{label:"Interviewer",widget:"select",optionsFrom:"interviewers"}}),
    date:text("Date",10,{ui:{label:"Date",inputType:"date"}}),timeZone:text("Time zone",120,{ui:{label:"Time zone",widget:"select",optionsFrom:"timeZones"}}),
    startTime:text("Start time",5,{ui:{label:"Start time",inputType:"time"}}),endTime:text("End time",5,{ui:{label:"End time",inputType:"time"}}),
    building:text("Building",180,{ui:{label:"Building",widget:"select",optionsFrom:"buildings"}}),floor:text("Floor",180,{ui:{label:"Floor",widget:"select",optionsFrom:"floors"}}),
    meetingRoom:text("Meeting room",180,{ui:{label:"Meeting room",widget:"select",optionsFrom:"rooms"}}),location:text("Venue",500),
  },required:["interviewer","date","timeZone","startTime","endTime"]},
  interview:{label:"Interview feedback",fields:{outcome:{...choice("Result",labels(recommendations)),ui:{label:"Result",widget:"radio",labels:labels(recommendations)}},notes:text("Feedback",12000,{ui:{label:"Feedback",widget:"textarea"}}),interviewer:text("Interviewer",120,{ui:{label:"Interviewer",widget:"select",optionsFrom:"interviewers"}})},required:["interviewer","outcome"]},
  offer:{label:"Offer",fields:{status:choice("Status",labels(offerStatuses),"draft","pills"),terms:text("Offer terms",12000,{ui:{label:"Offer terms",widget:"textarea"}})},required:[]},
};
export const applicationRoute="/applications/:applicationId/talent/:id";
const locationFields={id:identifier("Talent identifier"),applicationId:identifier("Application identifier")};
export const activityViews:Record<string,PageView>={};
for(const {value:tab} of activityTabs){
  activityViews[tab]={screen:"talent-profile",description:"Read actual "+tab.replaceAll("_"," ")+" records for the selected Application.",route:applicationRoute,aliases:["/talent/:id/applications/:applicationId"],navigation:{tab},query:[],
    params:object("Application location.",{...locationFields,...(tab==="interview"?{activityId:identifier("Scheduled interview to cancel")}: {})},["id","applicationId"]),returns:object("Loaded activity tab.",{items:list("Visible activity records and linked interview feedback.",activityRecord),pending:list("Awaiting evaluations.",pendingRecord)}),...(tab==="interview"?{actions:{cancel_interview:{label:"Cancel interview",description:"Cancel the selected scheduled interview using the same handler as its card button.",returns:object("Cancelled arrangement.",{id:{type:"string",description:"Arrangement identifier."}})}}}: {})};
}
for(const [kind,form] of Object.entries(activityForms)){
  const tab=kind==="interview_arrangement"?"interview":kind;
  activityViews["record_"+kind]=formView("Create or edit "+form.label+". Interview feedback may reference an arrangement or create one automatically.",applicationRoute,{
    ...locationFields,activityId:identifier("Existing activity to edit; empty creates a new record"),arrangementId:identifier("Scheduled interview to evaluate; optional"),
    ...form.fields,
  },["id","applicationId",...form.required],{screen:"talent-profile",aliases:["/talent/:id/applications/:applicationId"],navigation:{tab,editor:kind},query:["activityId","arrangementId"]});
}
export const assignmentFields={...locationFields,taskId:identifier("Existing evaluation request, when changing evaluator"),assigneeId:identifier("Evaluator account")};
assignmentFields.assigneeId.ui={label:"Evaluator",widget:"select",optionsFrom:"evaluators"};
activityViews.assignment=formView("Assign or reassign an outstanding resume evaluation. Only the original assigner can reassign.",applicationRoute,assignmentFields,["id","applicationId","assigneeId"],{
  screen:"talent-profile",aliases:["/talent/:id/applications/:applicationId"],navigation:{tab:"resume_evaluation",editor:"assignment"},query:["taskId"],
});
activityViews.withdraw=formView("Withdraw an outstanding evaluation request assigned by the current user.",applicationRoute,{...locationFields,taskId:identifier("Evaluation request to withdraw")},["id","applicationId","taskId"],{
  screen:"talent-profile",aliases:["/talent/:id/applications/:applicationId"],navigation:{tab:"resume_evaluation",editor:"withdraw"},query:["taskId"],
});

activityViews.interview_minutes=formView("Read and save human interview minutes. AI transcription is coming soon.",applicationRoute,{
  ...locationFields,activityId:identifier("Interview arrangement identifier"),minutes:text("Interview minutes",12000,{ui:{label:"Interview minutes",widget:"textarea"}}),
},["id","applicationId","activityId"],{screen:"talent-profile",aliases:["/talent/:id/applications/:applicationId"],navigation:{tab:"interview",editor:"minutes"},query:["activityId"]});
