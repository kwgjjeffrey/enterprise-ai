import {formView,identifier} from "@/lib/pages/fields";
import {peopleField,savePeopleToJob} from "@/lib/pages/people";
export const surface=formView("Send resume evaluations to the selected accounts. Prefills the job’s resume evaluators. Reassignment selects one account. Save to job appends the selected evaluators without granting access.","/recruitment/applications/:applicationId/talent/:id",{
  id:identifier("Talent identifier"),applicationId:identifier("Application identifier"),taskId:identifier("Existing evaluation request, when changing evaluator"),
  assigneeIds:peopleField("Evaluators","Registered evaluator accounts. Prefilled from this job’s resume evaluators.","evaluators"),saveToJob:savePeopleToJob("assigneeIds"),
},["id","applicationId","assigneeIds"],{screen:"talent-profile",query:["taskId"],aliases:["/recruitment/talent/:id","/recruitment/talent/:id/applications/:applicationId"],navigation:{tab:"resume_evaluation",editor:"assignment"}});
