import { formView, identifier, integer, list, object, text, choice } from "../../lib/pages/fields";
import type { PageSchema } from "../../lib/pages/schema";
import { activityForms } from "./schema";
import { talentRecord } from "../talent/resume.schema";
export const taskRecord=object("Resume evaluation task.",{
  id:{type:"string",description:"Task identifier."},applicationId:identifier("Application identifier"),talentId:identifier("Talent identifier"),
  candidate:text("Candidate"),job:text("Job"),assignee:text("Evaluator"),activityId:{type:["string","null"],description:"Saved evaluation, or null while pending."},
});
const status=choice("Task status",{pending:"Pending",completed:"Completed"},"pending","pills");
export const taskPage:PageSchema={
  screen:"tasks",asset_path:"recruitment/tasks",display_name:"My Tasks",description:"Tasks assigned to the signed-in user and their resume evaluation form.",default_view:"list",
  invocation:{kind:"page",target:"recruitment",route:"/tasks",handler:"task"},
  views:{
    list:{description:"Read the current user's pending or completed resume evaluation tasks.",query:["status"],params:object("Task filters.",{status},[]),
      returns:object("Actual visible tasks.",{items:list("Assigned evaluation tasks.",taskRecord),total:integer("Visible tasks.")})},
    review:formView("Read the task candidate's resume and complete the assigned evaluation. The server verifies task ownership.", "/tasks",{
      task:identifier("Pending evaluation task identifier"),status,...activityForms.resume_evaluation.fields,
    },["task","outcome"],{navigation:{mode:"review"},query:["task","status"],returns:object("Task resume and evaluation draft.",{
      values:object("Current draft.",{task:identifier(),status,...activityForms.resume_evaluation.fields}),pending:{type:"boolean",description:"Submission in progress."},error:text("Visible error"),
      task:taskRecord,record:talentRecord,
    })}),
  },
};
