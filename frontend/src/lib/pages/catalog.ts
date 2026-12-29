import {semanticsPage} from "@/features/semantics/schema";
import {agentAppsPage} from "@/features/pages/schema";
import type {PageSchema} from "./schema";
import {surfaceEntries} from "./schema";
import {viewRoute} from "./routes";
import {screenIds,type ScreenId} from "../../screen-ids";
import {talentListPage} from "@/features/talent/pages/list/schema";
import {talentCreatePage} from "@/features/talent/pages/create/schema";
import {talentEditPage} from "@/features/talent/pages/edit/schema";
import {jobsListPage} from "@/features/job/pages/list/schema";
import {jobsCreatePage} from "@/features/job/pages/create/schema";
import {jobsEditPage} from "@/features/job/pages/edit/schema";
import {leadsListPage} from "@/features/lead/pages/list/schema";
import {leadsCreatePage} from "@/features/lead/pages/create/schema";
import {leadsEditPage} from "@/features/lead/pages/edit/schema";
import {applicationsListPage} from "@/features/application/pages/list/schema";
import {jobsDetailPage} from "@/features/job/pages/detail/schema";
import {leadsDetailPage} from "@/features/lead/pages/detail/schema";
import {talentDetailPage} from "@/features/talent/pages/detail/schema";
import {tasksListPage} from "@/features/tasks/pages/list/schema";
import {settingsOfficesPage} from "@/features/settings/pages/offices/schema";
import {settingsChannelSourcesPage} from "@/features/settings/pages/channel-sources/schema";
import {settingsDepartmentsPage} from "@/features/settings/pages/departments/schema";
import {videoPage} from "../../features/video/schema";
import { docsPage, docPage } from "@/features/docs/schema";
import { taskListsPage, taskListPage } from "@/features/task-lists/schema";
import { sheetsPage, workbookPage } from "@/features/sheets/schema";
import { calendarPage, calendarEventPage } from "@/features/calendar/schema";
import { peoplePage, personPage } from "@/features/people/schema";
import { messagesPage, roomPage } from "@/features/messages/schema";
export const pages:readonly PageSchema[]=[talentListPage,talentCreatePage,talentEditPage,jobsListPage,jobsCreatePage,jobsEditPage,leadsListPage,leadsCreatePage,leadsEditPage,applicationsListPage,jobsDetailPage,leadsDetailPage,talentDetailPage,tasksListPage,settingsOfficesPage,settingsDepartmentsPage,settingsChannelSourcesPage,videoPage,semanticsPage,agentAppsPage,
  messagesPage,roomPage,peoplePage,personPage,docsPage,docPage,sheetsPage,workbookPage,taskListsPage,taskListPage,calendarPage,calendarEventPage,
];

export function collectPageRoutes(catalog:readonly PageSchema[]){
 const routes=new Map<string,ScreenId>();
 for(const page of catalog)for(const [name,view]of surfaceEntries(page)){
  const screen=view.screen??page.screen;
  if(!screenIds.includes(screen as ScreenId))throw new Error("Unregistered screen "+page.asset_path+"#"+name);
  for(const path of [viewRoute(page,name),...(view.aliases??[])]){
   if(routes.has(path)&&routes.get(path)!==screen)throw new Error("Conflicting screens for "+path);
   routes.set(path,screen as ScreenId);
  }
 }
 return [...routes].map(([path,screen])=>({path,screen}));
}
export const pageRoutes=collectPageRoutes(pages);

/** Shared public identity map; page declarations also generate the service metadata. */
import {publicTargets} from "./publication";
export function publicPageTarget(asset:string){
 for(const page of pages)for(const target of publicTargets(page))if(target.asset===asset)return {page,target};
 return undefined;
}
