/** One independently addressable page. Views are page tabs; editors implement its actions. */
import type {PageSchema} from "@/lib/pages/schema";
import {surface as main} from "@/features/lead/pages/create/views/main.schema";
export const leadsCreatePage:PageSchema = {
  asset_path:"recruitment/leads/create", display_name:"Create lead", description:"Create lead.", default_view:"main",
  screen:"lead-editor",
  invocation:{kind:"page",target:"recruitment",route:"/recruitment/leads/new",handler:"recruitment/leads/create"},
  views:{main},
};
