/** One independently addressable page. Views are page tabs; editors implement its actions. */
import type {PageSchema} from "@/lib/pages/schema";
import {surface as main} from "@/features/lead/pages/list/views/main.schema";
export const leadsListPage:PageSchema = {
  asset_path:"recruitment/leads/list", display_name:"Lead list", description:"Lead list.", default_view:"main",
  screen:"lead-list",
  invocation:{kind:"page",target:"recruitment",route:"/recruitment/leads",handler:"recruitment/leads/list"},
  views:{main},
};
