import {choice,object,text} from "@/lib/pages/fields";
import {personField,peopleField} from "@/lib/pages/people";
import {departmentField,departmentSnapshot} from "@/features/settings/department.schema";
export const jobPeopleFields={
  ownerId:personField("Owner","Account responsible for this job; grants access to the job and its applications."),
  collaboratorIds:peopleField("Collaborators","Accounts collaborating on this job; grants access to the job and its applications."),
  hiringManagerId:personField("Hiring manager","Hiring manager account; grants access to the job and its applications."),
  resumeEvaluatorIds:peopleField("Resume evaluators","Default accounts prefilled when sending resumes for evaluation. Does not grant access."),
  interviewerIds:peopleField("Interviewers","Preferred interviewer accounts offered first when scheduling interviews. Does not grant access."),
};
export const jobFields = {
  title: text("Job title"), departmentId: departmentField(), location: text("Location",120), employmentType: text("Employment type",80),
  status: choice("Status", { draft:"Draft", open:"Open", closed:"Closed" }, "draft"),
  description: text("Description",12000,{ui:{label:"Description",widget:"textarea"}}),
  requirements: text("Requirements",12000,{ui:{label:"Requirements",widget:"textarea"}}),
  ...jobPeopleFields,
};
export const jobRecord = object("Loaded job.", { id: {type:"string",description:"Job identifier."}, ...jobFields,department:text("Department",120),departmentRef:departmentSnapshot });
