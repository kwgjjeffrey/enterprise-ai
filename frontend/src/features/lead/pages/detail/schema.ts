/** One independently addressable page. Views are page tabs; editors implement its actions. */
import type {PageSchema} from "@/lib/pages/schema";
import {surface as main} from "@/features/lead/pages/detail/views/main.schema";
import {surface as convertForm} from "@/features/lead/pages/detail/actions/convert.schema";
import {surface as write_noteForm} from "@/features/lead/pages/detail/actions/write_note.schema";
export const leadsDetailPage:PageSchema = {
  asset_path:"recruitment/leads/detail", display_name:"Lead details", description:"Lead details.", default_view:"main",
  screen:"lead-profile",
  invocation:{kind:"page",target:"recruitment",route:"/recruitment/leads/:id",handler:"recruitment/leads/detail"},
  views:{main},
  editors:{convert:{view:"main",form:convertForm}, write_note:{view:"main",form:write_noteForm}},
};
