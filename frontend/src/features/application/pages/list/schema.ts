/** One independently addressable page. Views are page tabs; editors implement its actions. */
import type {PageSchema} from "@/lib/pages/schema";
import {surface as main} from "@/features/application/pages/list/views/main.schema";
export const applicationsListPage:PageSchema = {
  asset_path:"recruitment/applications/list", display_name:"Applications", description:"Applications.", default_view:"main",
  screen:"application-list",
  invocation:{kind:"page",target:"recruitment",route:"/recruitment/applications",handler:"recruitment/applications/list"},
  views:{main},
};
