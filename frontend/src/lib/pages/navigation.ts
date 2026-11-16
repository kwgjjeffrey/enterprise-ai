import { useLocation, useNavigate } from "react-router-dom";
import { defaults, queryFor } from "./contract";
import { fillRoute, viewRoute } from "./routes";
import type { PageSchema } from "./schema";
import {surface} from "./schema";
export function pageUrl(page:PageSchema,name:string,params:Record<string,unknown>={}){
  const view=surface(page,name), values={...defaults(view),...params};
  const query=queryFor(view,values);
  for(const [key,value] of Object.entries(view.navigation??{}))query.set(key,value);
  return fillRoute(viewRoute(page,name),values)+(query.size?"?"+query:"");
}
export function useViewNavigation(){
  const navigate=useNavigate(),{hash}=useLocation();
  return (page:PageSchema,name:string,params:Record<string,unknown>={},replace=false)=>navigate(pageUrl(page,name,params)+window.location.hash,{replace});
}
