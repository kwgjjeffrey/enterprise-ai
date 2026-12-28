import {formView,identifier} from "@/lib/pages/fields";
import {leadFields} from "@/features/lead/record.schema";
export const surface=formView("Edit a Lead and its owner. Phone is optional.","/recruitment/leads/:id/edit",{id:identifier("Lead identifier"),...leadFields},["id","name"],{screen:"lead-editor"});
