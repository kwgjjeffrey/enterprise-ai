import {formView,identifier} from "@/lib/pages/fields";
import {jobFields} from "@/features/job/record.schema";
export const surface = formView("Create a job and its access roles and scheduling defaults.","/recruitment/jobs/new",{...jobFields},["title","ownerId"],{screen:"job-editor"});
