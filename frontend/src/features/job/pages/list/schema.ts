/** One independently addressable page. Views are page tabs; editors implement its actions. */
import type {PageSchema} from "@/lib/pages/schema";
import {surface as main} from "@/features/job/pages/list/views/main.schema";
export const jobsListPage:PageSchema = {
  asset_path:"recruitment/jobs/list", display_name:"Jobs", description:"Job list.", default_view:"main",
  screen:"job-list",
  invocation:{kind:"page",target:"recruitment",route:"/recruitment/jobs",handler:"recruitment/jobs/list"},
  views:{main},
};
