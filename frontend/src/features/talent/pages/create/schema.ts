/** One independently addressable page. Views are page tabs; editors implement its actions. */
import type {PageSchema} from "@/lib/pages/schema";
import {surface as main} from "@/features/talent/pages/create/views/main.schema";
export const talentCreatePage:PageSchema = {
  asset_path:"recruitment/talent/create", display_name:"Create talent", description:"Create talent.", default_view:"main",
  screen:"talent-editor",
  invocation:{kind:"page",target:"recruitment",route:"/recruitment/talent/new",handler:"recruitment/talent/create"},
  views:{main},
};
