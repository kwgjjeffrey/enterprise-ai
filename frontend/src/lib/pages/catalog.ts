import { applicationPage } from "../../features/application/schema";
import { leadPage } from "../../features/lead/schema";
import { taskPage } from "../../features/activity/tasks.schema";
import { jobPage } from "../../features/job/schema";
import { talentPage } from "../../features/talent/schema";

/** Application composition only. Identity, bindings and contracts stay with each feature. */
export const pages = [talentPage, jobPage, applicationPage, leadPage, taskPage] as const;

import { screenIds } from "../../screen-ids";
import type { ScreenId } from "../../screen-ids";
import type { PageSchema } from "./schema";
import { viewRoute } from "./routes";
export function collectPageRoutes(catalog:readonly PageSchema[]){
  const routes=new Map<string,ScreenId>();
  for(const page of catalog)for(const [name,view] of Object.entries(page.views)){
    const screen=view.screen??page.screen;
    if(!screenIds.includes(screen as ScreenId))throw new Error("Unregistered screen for "+page.asset_path+"#"+name);
    for(const path of [viewRoute(page,name),...(view.aliases??[])]){
      if(routes.has(path)&&routes.get(path)!==screen)throw new Error("Conflicting screens for "+path);
      routes.set(path,screen as ScreenId);
    }
  }
  return [...routes].map(([path,screen])=>({path,screen}));
}
export const pageRoutes=collectPageRoutes(pages);
