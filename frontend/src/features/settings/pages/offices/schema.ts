/** One independently addressable page. Views are page tabs; editors implement its actions. */
import type {PageSchema} from "@/lib/pages/schema";
import {surface as main} from "@/features/settings/pages/offices/views/main.schema";
export const settingsOfficesPage:PageSchema = {
  asset_path:"recruitment/settings/offices", display_name:"Office settings", description:"Office settings.", default_view:"main",
  screen:"settings",
  invocation:{kind:"page",target:"recruitment",route:"/recruitment/settings",handler:"recruitment/settings/offices"},
  views:{main},
};
