import { formView, identifier, object, text, choice } from "../../lib/pages/fields";
export const jobFields = {
  title: text("Job title"), department: text("Department",120), location: text("Location",120), employmentType: text("Employment type",80),
  status: choice("Status", { draft:"Draft", open:"Open", closed:"Closed" }, "draft"),
  description: text("Description",12000,{ui:{label:"Description",widget:"textarea"}}),
  requirements: text("Requirements",12000,{ui:{label:"Requirements",widget:"textarea"}}),
};
export const jobRecord = object("Loaded job.", { id: {type:"string",description:"Job identifier."}, ...jobFields });
export const jobViews = {
  detail: { screen:"job-detail", description: "Read the actual job definition and hiring requirements.", route: "/jobs/:id", query: [],
    params: object("Job location.", { id:identifier("Job identifier") }, ["id"]), returns: object("Loaded job definition.", {record:jobRecord}) },
  new: formView("Create a job. Filling only changes the visible draft; action save persists it.", "/jobs/new", jobFields, ["title"],{screen:"job-editor"}),
  edit: formView("Edit an existing job and its recruiting requirements.", "/jobs/:id/edit", {id:identifier("Job identifier"),...jobFields}, ["id","title"],{screen:"job-editor"}),
};
