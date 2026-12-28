/** One independently addressable page. Views are page tabs; editors implement its actions. */
import type {PageSchema} from "@/lib/pages/schema";
import {surface as main} from "@/features/job/pages/detail/views/main.schema";
import {surface as add_candidateForm} from "@/features/job/pages/detail/actions/add_candidate.schema";
export const jobsDetailPage:PageSchema = {
  asset_path:"recruitment/jobs/detail", display_name:"Job details", description:"Job details.", default_view:"main",
  screen:"job-detail",
  invocation:{kind:"page",target:"recruitment",route:"/recruitment/jobs/:id",handler:"recruitment/jobs/detail"},
  views:{main},
  editors:{add_candidate:{view:"main",form:add_candidateForm}},
};
