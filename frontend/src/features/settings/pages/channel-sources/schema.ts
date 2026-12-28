import type {PageSchema} from "@/lib/pages/schema";
import {surface as main} from "./views/main.schema";
export const settingsChannelSourcesPage:PageSchema={
  asset_path:"recruitment/settings/channel-sources",display_name:"Channel source settings",description:"Configure shared channel-sources and read their stable IDs and materialized ancestor paths.",default_view:"main",screen:"settings-channel-sources",
  invocation:{kind:"page",target:"recruitment",route:"/recruitment/settings/channel-sources",handler:"recruitment/settings/channel-sources"},views:{main},
};
