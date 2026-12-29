import {formView,identifier} from "@/lib/pages/fields";
import {leadFields} from "@/features/lead/record.schema";
export const surface=formView("Create a Lead and its owner. Phone is optional.","/recruitment/leads/new",{...leadFields},["name"],{screen:"lead-editor"});
