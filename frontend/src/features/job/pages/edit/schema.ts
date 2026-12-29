/** One independently addressable page. Views are page tabs; editors implement its actions. */
import type {PageSchema} from "@/lib/pages/schema";
import {surface as main} from "@/features/job/pages/edit/views/main.schema";
export const jobsEditPage:PageSchema = {
  asset_path:"recruitment/jobs/edit", display_name:"Edit job", description:main.description, default_view:"main",
  screen:"job-editor",
  invocation:{kind:"page",target:"recruitment",route:"/recruitment/jobs/:id/edit",handler:"recruitment/jobs/edit"},
  views:{main},
};
