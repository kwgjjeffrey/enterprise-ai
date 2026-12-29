/** One independently addressable page. Views are page tabs; editors implement its actions. */
import type {PageSchema} from "@/lib/pages/schema";
import {surface as main} from "@/features/tasks/pages/list/views/main.schema";
import {surface as reviewForm} from "@/features/tasks/pages/list/actions/review.schema";
export const tasksListPage:PageSchema = {
  asset_path:"recruitment/tasks/list", display_name:"My tasks", description:"My tasks.", default_view:"main",
  screen:"tasks",
  invocation:{kind:"page",target:"recruitment",route:"/recruitment/tasks",handler:"recruitment/tasks/list"},
  views:{main},
  editors:{review:{view:"main",form:reviewForm}},
};
