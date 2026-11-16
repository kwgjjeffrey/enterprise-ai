/** Application business page identity; the shared profile UI consumes this declaration. */
import type {BusinessPageSchema}from"@/lib/pages/schema";
export const applicationDetailSchema={
 asset_path:"recruitment/applications/detail",
 description:"Inspect one person's application for one job, its current stage, and its recruiting activities.",
 sections:["resume","resume_evaluation","test","interview","offer"],defaultSection:"resume",requires:["id","applicationId"],
 forms:["record_evaluation","record_test","schedule_interview","record_feedback","record_offer","assign_evaluator","withdraw_evaluation","save_minutes"],
}as const satisfies BusinessPageSchema;
