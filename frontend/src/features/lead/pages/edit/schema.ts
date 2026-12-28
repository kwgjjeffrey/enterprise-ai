/** One independently addressable page. Views are page tabs; editors implement its actions. */
import type {PageSchema} from "@/lib/pages/schema";
import {surface as main} from "@/features/lead/pages/edit/views/main.schema";
export const leadsEditPage:PageSchema = {
  asset_path:"recruitment/leads/edit", display_name:"Edit lead", description:"Edit lead.", default_view:"main",
  screen:"lead-editor",
  invocation:{kind:"page",target:"recruitment",route:"/recruitment/leads/:id/edit",handler:"recruitment/leads/edit"},
  views:{main},
};
