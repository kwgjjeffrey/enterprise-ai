/** One independently addressable page. Views are page tabs; editors implement its actions. */
import {applicationDetailSchema}from"@/features/application/pages/detail/schema";
import type {PageSchema} from "@/lib/pages/schema";
import {surface as resume} from "@/features/talent/pages/detail/views/resume.schema";
import {surface as resume_evaluation} from "@/features/application/pages/detail/sections/resume_evaluation.schema";
import {surface as test} from "@/features/application/pages/detail/sections/test.schema";
import {surface as interview} from "@/features/application/pages/detail/sections/interview.schema";
import {surface as offer} from "@/features/application/pages/detail/sections/offer.schema";
import {surface as notes} from "@/features/talent/pages/detail/views/notes.schema";
import {surface as add_to_jobForm} from "@/features/talent/pages/detail/actions/add_to_job.schema";
import {surface as record_evaluationForm} from "@/features/application/pages/detail/forms/record_evaluation.schema";
import {surface as record_testForm} from "@/features/application/pages/detail/forms/record_test.schema";
import {surface as schedule_interviewForm} from "@/features/application/pages/detail/forms/schedule_interview.schema";
import {surface as record_feedbackForm} from "@/features/application/pages/detail/forms/record_feedback.schema";
import {surface as record_offerForm} from "@/features/application/pages/detail/forms/record_offer.schema";
import {surface as assign_evaluatorForm} from "@/features/application/pages/detail/forms/assign_evaluator.schema";
import {surface as withdraw_evaluationForm} from "@/features/application/pages/detail/forms/withdraw_evaluation.schema";
import {surface as save_minutesForm} from "@/features/application/pages/detail/forms/save_minutes.schema";
export const talentDetailPage:PageSchema = {
  asset_path:"recruitment/talent/detail", display_name:"Candidate profile", description:"Candidate profile.", default_view:"resume",
  semanticPages:[
    {asset_path:"recruitment/talent/detail",description:"Read a person's resume and shared communication history; list their applications to continue a recruiting process.",sections:["resume","notes"],defaultSection:"resume",forms:["add_to_job"],excludeParams:["applicationId","stage","archiveReasons","channelSourceId"],excludeActions:["change_stage","archive","restore","change_channel_source"],excludeReturns:["application"],sectionDescriptions:{resume:"Candidate resume, contacts and available applications. Open an Application to inspect its stage and recruiting activities."}},
    applicationDetailSchema,
  ],
  screen:"talent-profile",
  invocation:{kind:"page",target:"recruitment",route:"/talent/:id",handler:"recruitment/talent/detail"},
  views:{resume, resume_evaluation, test, interview, offer, notes},
  editors:{add_to_job:{view:"resume",form:add_to_jobForm}, record_evaluation:{view:"resume_evaluation",form:record_evaluationForm}, record_test:{view:"test",form:record_testForm}, schedule_interview:{view:"interview",form:schedule_interviewForm}, record_feedback:{view:"interview",form:record_feedbackForm}, record_offer:{view:"offer",form:record_offerForm}, assign_evaluator:{view:"resume_evaluation",form:assign_evaluatorForm}, withdraw_evaluation:{view:"resume_evaluation",form:withdraw_evaluationForm}, save_minutes:{view:"interview",form:save_minutesForm}},
};
