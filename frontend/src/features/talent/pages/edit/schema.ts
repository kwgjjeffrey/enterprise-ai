/** One independently addressable page. Views are page tabs; editors implement its actions. */
import type {PageSchema} from "@/lib/pages/schema";
import {surface as main} from "@/features/talent/pages/edit/views/main.schema";
export const talentEditPage:PageSchema = {
  asset_path:"recruitment/talent/edit", display_name:"Edit talent", description:"Edit talent.", default_view:"main",
  screen:"talent-editor",
  invocation:{kind:"page",target:"recruitment",route:"/recruitment/talent/:id/edit",handler:"recruitment/talent/edit"},
  views:{main},
};
