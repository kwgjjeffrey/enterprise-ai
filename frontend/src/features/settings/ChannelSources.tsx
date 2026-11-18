import {SchemaForm} from "@/components/schema-fields";
import {Button} from "@/components/ui/button";
import {channelSourceChoices,type ChannelSources as Configuration} from "@/components/omni/channel-source";
import {send,request,useApi} from "@/lib/api";
import {usePageForm} from "@/lib/pages/use-form";
import {settingsChannelSourcesPage} from "./pages/channel-sources/schema";
import {SettingsTabs} from "./Settings";
import {useState,useEffect} from "react";

export function ChannelSources(){
  const live=useApi<Configuration>("/api/config/channel-sources");
  const [snapshot,setSnapshot]=useState<Configuration>();
  useEffect(()=>{if(!snapshot&&live.data)setSnapshot(live.data);},[snapshot,live.data]);
  // Keep the editor revision attached to its loaded snapshot. Background cache
  // invalidation must not silently upgrade a stale draft to a newer revision.
  const config={data:snapshot,loading:!snapshot&&live.loading,error:!snapshot?live.error:undefined,retry:live.retry,setData:setSnapshot};
  const [saved,setSaved]=useState("");
  const form=usePageForm({page:settingsChannelSourcesPage,view:"main",ready:!config.loading&&Boolean(config.data),error:config.error,
    options:()=>({channelSources:channelSourceChoices(config.data)}),loaded:()=>config.data?{configuration:config.data}:undefined,
    preparePatch:(patch)=>{
      if(!Object.hasOwn(patch,"id"))return patch;
      const node=config.data?.nodes.find(n=>n.id===patch.id);
      return {name:node?.name??"",parentId:node?.parentId??null,...patch};
    },
    actions:{save:async values=>{
      const result=await send<{id:string;configuration:Configuration}>("/api/config/channel-sources","PUT",{...values,expectedRevision:config.data!.revision});
      config.setData(result.configuration);form.change({...values,id:result.id});setSaved("Channel source saved.");return result;
    },remove:async values=>{
      if(!values.id)throw new Error("Select a channel source to delete.");
      const configuration=await request<Configuration>("/api/config/channel-sources/"+values.id,{method:"DELETE",headers:{"Content-Type":"application/json"},body:JSON.stringify({expectedRevision:config.data!.revision})});
      config.setData(configuration);form.change({id:null,name:"",parentId:null});setSaved("Channel source deleted.");return {configuration};
    }},
  });
  return <div className="talent-content workflow-page"><h1>Settings</h1><SettingsTabs value="channel-sources"/>
    <h2>Channel sources</h2><p className="workflow-muted">Select a channel source to rename or move it. Clear the selection to add a new channel source. Report filters include all child channel sources. Channel sources with children or Applications cannot be deleted. System defaults cannot be deleted.</p>
    {config.loading&&<p role="status">Loading channel sources…</p>}
    {config.error&&<Button variant="outline" onClick={config.retry}>Retry</Button>}
    <SchemaForm controller={{...form,change:patch=>{setSaved("");form.change(patch);}}} label="Save channel source"/>
    <div className="workflow-actions"><Button variant="outline" disabled={form.pending||!form.ready} onClick={()=>{setSaved("");form.change({id:null,name:"",parentId:null});}}>New channel source</Button>
      <Button variant="destructive" disabled={form.pending||!form.ready||!form.values.id} onClick={()=>form.invoke("remove")}>Delete channel source</Button>
      <Button variant="ghost" disabled={form.pending} onClick={()=>window.location.reload()}>Reload configuration</Button></div>
    {saved&&<p role="status">{saved}</p>}
  </div>;
}
