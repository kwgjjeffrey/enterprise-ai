import {choice,identifier,object,text,selectFields,strings,integer,list} from "@/lib/pages/fields";
import {channelSourceSnapshot} from "@/features/settings/channel-source.schema";
import {stages} from "./api";
export const applicationColumns = [
  {field:"talentName",label:"Candidate"},{field:"jobTitle",label:"Job"},{field:"stage",label:"Stage"},
] as const;
export const applicationRecord=object("The candidate, job and current recruiting stage shown by the page.",{
  id:{type:"string",description:"Application identifier used to open its recruiting process.",semantic:{reference:"recruitment/applications/detail"}},
  talentId:identifier("Candidate whose application this is","recruitment/talent/detail"),talentName:text("Candidate name"),
  jobId:identifier("Job this candidate is being considered for","recruitment/jobs/detail"),jobTitle:text("Job title"),department:text("Current job department"),
  status:choice("Application status",{active:"Active",archived:"Archived"},"active"),
  channelSource:channelSourceSnapshot,
  archiveReasons:strings("Preset and custom archive reasons stored together"),
  updatedAt:integer("Last modification timestamp in epoch milliseconds; required for concurrent status changes."),
  stage:choice("Current recruiting stage",Object.fromEntries(stages.map(item=>[item.value,item.label])),"screening"),
});
export const candidateOverview=object("Candidate information used for a recruiting decision.",{
  id:identifier("Talent identifier"),name:text("Candidate name"),location:text("Location"),experienceYears:integer("Years of work experience"),
  recentWork:list("Most recent two companies and roles",object("Work entry",{company:text("Company"),role:text("Role")})),
  education:list("Schools and fields of study",object("Education entry",{school:text("School"),field:text("Field of study")})),
});
export const applicationListRecord=object("One displayed candidate and their application.",{...applicationRecord.properties,candidate:candidateOverview});
export const pipelineCounts=object("Current counts, independent of candidate search and selected stage.",{
  active:integer("All active applications including Hired"),archived:integer("Archived applications"),
  stages:object("Active applications grouped by current stage",Object.fromEntries(stages.map(item=>[item.value,integer(item.label+" count")]))),
});
export const jobPipelineRecord=object("A visible job and its pipeline counts",{jobId:identifier("Job identifier","recruitment/jobs/detail"),jobTitle:text("Job title"),department:text("Department"),jobStatus:text("Job status"),...pipelineCounts.properties});
export const applicationOption=selectFields(applicationRecord,["id","jobId","jobTitle","department","channelSource","stage","status","archiveReasons","updatedAt"],"A job shown in the candidate's Application selector.");

export const archiveReasonsField = list("Preset and custom archive reasons share one list.",text("Archive reason",120));
archiveReasonsField.default=[];
archiveReasonsField.maxItems=20;
archiveReasonsField.ui={label:"Archive reasons",widget:"multi-choice",hideLabel:true,inlineTags:true,options:["Not a fit","Candidate withdrew","Position closed","Offer declined","No response"].map(value=>({value,label:value}))};

export const activityCountsRecord=object("Visible activity-card counts for the selected Application; zero is empty, not an unloaded placeholder.",{
  resume_evaluation:integer("Recorded evaluations plus pending requests; completed and withdrawn requests are excluded."),
  test:integer("Test records including pending tests."),interview:integer("Interview arrangements including cancelled/completed; linked feedback is nested and never counted again."),offer:integer("Offer records including drafts."),
});
