import { choice, formView, identifier, integer, list, object, savedResult, text } from "../../lib/pages/fields";
import type { PageSchema } from "../../lib/pages/schema";
import { stages } from "./api";
import { activityViews, applicationRoute } from "../activity/schema";
import { talentRecord } from "../talent/resume.schema";
import { talentNotesView } from "../lead/schema";
export const applicationRecord=object("Application flow.",{
  id:{type:"string",description:"Application identifier."},talentId:identifier("Talent identifier"),talentName:text("Candidate"),jobId:identifier("Job identifier"),jobTitle:text("Job"),
  stage:choice("Stage",Object.fromEntries(stages.map(item=>[item.value,item.label])),"applied"),
  updatedAt:integer("Last update timestamp."),stageHistory:list("Persisted stage transitions.",object("Stage transition.",{
    id:integer("Transition identifier."),fromStage:{type:["string","null"],description:"Previous stage."},toStage:text("New stage"),changedAt:integer("Change timestamp."),
  })),
},["id","talentId","talentName","jobId","jobTitle","stage","updatedAt"]);
const location={id:identifier("Talent identifier"),applicationId:identifier("Application identifier")};
export const applicationPage: PageSchema={
  screen:"application-list",asset_path:"recruitment/applications",display_name:"Applications",description:"Recruiting flows for Talent and Jobs, with resume, evaluation, test, interview, offer and communication views.",default_view:"list",
  invocation:{kind:"page",target:"recruitment",route:"/applications",handler:"application"},
  views:{
    list:{description:"Search candidates or jobs and filter recruiting stage, Talent or Job.",query:["q","stage","talentId","jobId"],
      params:object("Application filters.",{
        q:text("Search applications",120,{ui:{label:"Search applications",widget:"search",placeholder:"Search applications…"}}),
        stage:{type:["string","null"],description:"Application stage.",default:null,enum:[null,...stages.map(item=>item.value)],ui:{label:"Stage",widget:"select",labels:Object.fromEntries(stages.map(item=>[item.value,item.label]))}},
        talentId:identifier("Talent filter"),jobId:identifier("Job filter"),
      },[]),returns:object("Loaded applications.",{items:list("Visible applications.",applicationRecord),total:integer("Matching rows."),visibleCount:integer("Displayed rows.")})},
    detail:{screen:"talent-profile",description:"Read the candidate resume and the selected recruiting flow. The stage parameter is a draft until action change_stage.",route:applicationRoute,
      aliases:["/talent/:id/applications/:applicationId"],query:[],mode:"form",
      params:object("Application location and stage selection.",{...location,stage:choice("Application stage",Object.fromEntries(stages.map(item=>[item.value,item.label])),"applied")},["id","applicationId"]),
      returns:object("Actual candidate and selected recruiting flow.",{record:talentRecord,application:applicationRecord}),
      actions:{change_stage:{label:"Change stage",description:"Persist the selected stage using the same concurrency-checked handler as the stage control.",returns:savedResult}}},
    new:formView("Add the Talent to an open Job, excluding existing applications.", "/talent/:id",{
      id:identifier("Talent identifier"),jobId:{...identifier("Job identifier"),ui:{label:"Job",widget:"select",optionsFrom:"jobs"}},
    },["id","jobId"],{screen:"talent-profile",navigation:{panel:"add_application"},aliases:[applicationRoute,"/talent/:id/applications/:applicationId"]}),
    new_for_job:formView("Add an existing Talent to this open Job. Search to select the same candidate offered by the page.", "/jobs/:id",{
      id:identifier("Job identifier"),q:text("Find a candidate",120),talentId:{...identifier("Talent identifier"),ui:{label:"Candidate",widget:"select",optionsFrom:"candidates"}},
    },["id","talentId"],{screen:"job-detail",navigation:{panel:"add_candidate"}}),
    ...activityViews,
    notes:{...talentNotesView,route:applicationRoute,aliases:["/talent/:id/applications/:applicationId"],
      params:object("Application location and communication draft.",{...location,body:talentNotesView.params.properties.body},["id","applicationId","body"])},
  },
};
