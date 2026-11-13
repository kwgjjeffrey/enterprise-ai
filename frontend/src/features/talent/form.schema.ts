import { formView, identifier, object } from "../../lib/pages/fields";
import { talentFields, talentRecord } from "./resume.schema";
export const talentViews = {
  detail: {screen:"talent-profile",description:"Read the loaded candidate resume and contact details.",route:"/talent/:id",query:[],
    params:object("Talent location.",{id:identifier("Talent identifier")},["id"]),returns:object("Loaded candidate.",{record:talentRecord})},
  new: formView("Create a canonical Talent profile. A phone value is required; no international phone format is imposed. Filling is a draft until action save.", "/talent/new", talentFields, ["name","phoneE164"],{screen:"talent-editor"}),
  edit: formView("Edit the candidate profile and nested resume in the real form.", "/talent/:id/edit", {id:identifier("Talent identifier"),...talentFields}, ["id","name","phoneE164"],{screen:"talent-editor"}),
};
