import { useState } from "react";
import {useNavigate} from "react-router-dom";
import { SchemaForm } from "@/components/schema-fields";
import { Button } from "@/components/ui/button";
import { Tabs } from "@/components/omni/navigation";
import { send, useApi } from "@/lib/api";
import { usePageForm } from "@/lib/pages/use-form";
import { settingsPage } from "./schema";
import type { Office } from "../activity/InterviewForm";
export function SettingsTabs({value}:{value:string}){
  const navigate=useNavigate();
  return <Tabs label="Settings" value={value} onChange={next=>navigate((next==="offices"?"/recruitment/settings":"/recruitment/settings/"+next)+window.location.hash)} items={[{value:"offices",label:"Offices & meeting rooms",content:null},{value:"departments",label:"Departments",content:null},{value:"channel-sources",label:"Channel sources",content:null}]}/>;
}
export function Settings(){
  const config=useApi<Office[]>("/api/config/offices");
  const [saved,setSaved]=useState(false);
  const form=usePageForm({page:settingsPage,view:"main",initial:{offices:config.data??[]},ready:!config.loading&&Boolean(config.data),error:config.error,
    actions:{save:async values=>{const offices=await send<Office[]>("/api/config/offices","PUT",{offices:values.offices,expected:config.data});config.setData(offices);setSaved(true);return {offices};}}});
  return <div className="talent-content workflow-page"><h1>Settings</h1>
    <SettingsTabs value="offices"/>
    <h2>Offices & meeting rooms</h2><p className="workflow-muted">Configure buildings and their addresses, then add floors and meeting rooms. Saved locations are available when scheduling an on-site interview.</p>
    {config.loading&&<p role="status">Loading office settings…</p>}
    {config.error&&<Button variant="outline" onClick={config.retry}>Retry</Button>}
    <SchemaForm controller={{...form,change:patch=>{setSaved(false);form.change(patch);}}} label="Save office settings"/>
    {saved&&<p role="status">Office settings saved.</p>}
  </div>;
}
