/** One independently addressable page. Views are page tabs; editors implement its actions. */
import type {PageSchema} from "@/lib/pages/schema";
import {surface as main} from "@/features/job/pages/create/views/main.schema";
export const jobsCreatePage:PageSchema = {
  asset_path:"recruitment/jobs/create", display_name:"Create job", description:"Create job.", default_view:"main",
  screen:"job-editor",
  invocation:{kind:"page",target:"recruitment",route:"/recruitment/jobs/new",handler:"recruitment/jobs/create"},
  views:{main},
};
