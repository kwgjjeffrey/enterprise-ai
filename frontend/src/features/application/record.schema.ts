import {choice,identifier,object,text,selectFields} from "@/lib/pages/fields";
import {stages} from "./api";
export const applicationColumns = [
  {field:"talentName",label:"Candidate"},{field:"jobTitle",label:"Job"},{field:"stage",label:"Stage"},
] as const;
export const applicationRecord=object("The candidate, job and current recruiting stage shown by the page.",{
  id:{type:"string",description:"Application identifier used to open its recruiting process.",semantic:{reference:"recruitment/applications/detail"}},
  talentId:identifier("Candidate whose application this is","recruitment/talent/detail"),talentName:text("Candidate name"),
  jobId:identifier("Job this candidate is being considered for","recruitment/jobs/detail"),jobTitle:text("Job title"),
  stage:choice("Current recruiting stage",Object.fromEntries(stages.map(item=>[item.value,item.label])),"applied"),
});
export const applicationListRecord=selectFields(applicationRecord,["id","talentId","jobId",...applicationColumns.map(column=>column.field)],"One displayed application row; identifiers support opening its candidate or job.");
export const applicationOption=selectFields(applicationRecord,["id","jobId","jobTitle"],"A job shown in the candidate's Application selector.");
