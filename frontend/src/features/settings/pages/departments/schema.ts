import type {PageSchema} from "@/lib/pages/schema";
import {surface as main} from "./views/main.schema";
export const settingsDepartmentsPage:PageSchema={
  asset_path:"recruitment/settings/departments",display_name:"Department settings",description:"Configure shared departments and read their stable IDs and materialized ancestor paths.",default_view:"main",screen:"settings-departments",
  invocation:{kind:"page",target:"recruitment",route:"/recruitment/settings/departments",handler:"recruitment/settings/departments"},views:{main},
};
