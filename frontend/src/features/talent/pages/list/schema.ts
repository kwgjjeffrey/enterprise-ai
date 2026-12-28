/** One independently addressable page. Views are page tabs; editors implement its actions. */
import type {PageSchema} from "@/lib/pages/schema";
import {surface as main} from "@/features/talent/pages/list/views/main.schema";
export const talentListPage:PageSchema = {
  asset_path:"recruitment/talent/list", display_name:"Talent Pool", description:"Talent list.", default_view:"main",
  screen:"talent-list",
  invocation:{kind:"page",target:"recruitment",route:"/recruitment/talent",handler:"recruitment/talent/list"},
  views:{main},
};
